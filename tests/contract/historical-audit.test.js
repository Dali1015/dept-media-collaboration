/**
 * R12/R13 回归测试：
 * - 取消后的历史贡献只追加，不恢复执行或改变终态；
 * - 自动关闭在任意触发点都写独立审计；越权与无效凭证拒绝也留痕。
 */

const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const memberActions = require('../../cloudfunctions/member/logic').actions;
const authActions = require('../../cloudfunctions/auth/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');
const { newToken } = require('../../cloudfunctions/_shared/token');

function seed(over = {}) {
  return new FakeStore(
    Object.assign(
      {
        members: [
          {
            _id: 'office',
            name: '行政',
            department: 'office',
            roles: [ROLES.ADMIN_DEPARTMENT],
            status: 'active'
          },
          {
            _id: 'director',
            name: '负责人',
            department: 'image',
            roles: [ROLES.IMAGE_DIRECTOR],
            status: 'active'
          },
          {
            _id: 'staff',
            name: '干事',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          }
        ],
        wechatBindings: [
          { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
        ],
        activities: [],
        tasks: [],
        taskParticipants: [],
        submissions: [],
        auditLogs: [],
        invitations: []
      },
      over
    )
  );
}

test('R12：取消后可由负责人登记历史贡献，任务与活动终态不变', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'cancelled',
        majorChangeStatus: 'none',
        firstPublishedAt: new Date(),
        requiredTaskIds: ['t1']
      }
    ],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 1,
        publishStatus: 'published',
        status: 'pending_review',
        required: true,
        deliverOwnerId: null
      }
    ],
    taskParticipants: [
      {
        _id: 'p1',
        taskId: 't1',
        memberId: 'staff',
        state: 'ended_by_cancel',
        isDeliverOwner: false
      }
    ]
  });

  const res = await runAction(
    deliveryActions,
    store,
    'director-openid',
    'delivery.appendHistoricalContribution',
    {
      taskId: 't1',
      contributorId: 'staff',
      content: { note: '已拍摄的部分素材' },
      note: '取消前已完成'
    }
  );
  expect(res.submissionId).toBeTruthy();
  const sub = await store.get('submissions', res.submissionId);
  expect(sub.status).toBe('historical');
  expect(sub.contributorId).toBe('staff');

  expect((await store.get('tasks', 't1')).status).toBe('pending_review');
  expect((await store.get('activities', 'act1')).closeStatus).toBe('cancelled');

  await expect(
    runAction(deliveryActions, store, 'staff-openid', 'delivery.appendHistoricalContribution', {
      taskId: 't1',
      contributorId: 'staff',
      content: { note: '越权追加' }
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('R12：活动未终止时不得登记历史贡献', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        firstPublishedAt: new Date(),
        requiredTaskIds: ['t1']
      }
    ],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 1,
        publishStatus: 'published',
        status: 'executing',
        required: true,
        deliverOwnerId: 'staff'
      }
    ],
    taskParticipants: [{ _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active' }]
  });

  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.appendHistoricalContribution', {
      taskId: 't1',
      contributorId: 'staff',
      content: { note: '提前追加' }
    })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });
});

test('R13：正常审核触发自动关闭时写独立关闭审计', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        firstPublishedAt: new Date(),
        requiredTaskIds: ['t1']
      }
    ],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 1,
        publishStatus: 'published',
        status: 'executing',
        required: true,
        deliverOwnerId: 'staff',
        firstPublishedAt: new Date(),
        activeParticipantMemberIds: ['staff'],
        allTimeParticipantMemberIds: ['staff']
      }
    ],
    taskParticipants: [{ _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active' }]
  });

  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: sub.submissionId,
    result: 'approve'
  });

  const logs = await store.find('auditLogs', { type: 'activity_auto_close' });
  expect(logs.length).toBe(1);
  expect(logs[0].objectId).toBe('act1');
  expect(logs[0].after.source).toBe('deliverable_review');
  expect(logs[0].actorId).toBe('director');
});

test('R13：越权调用与无效凭证拒绝分别留痕', async () => {
  const store = seed();

  await expect(
    runAction(memberActions, store, 'staff-openid', 'member.createMember', {
      name: '越权建档',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF]
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

  const deniedLogs = await store.find('auditLogs', { type: 'auth_denied' });
  expect(deniedLogs.length).toBe(1);
  expect(deniedLogs[0].objectId).toBe('member.createMember');
  expect(deniedLogs[0].result).toBe('denied');
  expect(deniedLogs[0].actorId).toBe('staff');

  await expect(
    runAction(authActions, store, 'ghost-openid', 'auth.bindInvitation', { token: newToken() })
  ).rejects.toMatchObject({ code: 'INV_UNVERIFIED' });

  const invLogs = await store.find('auditLogs', { type: 'invitation_bind_denied' });
  expect(invLogs.length).toBe(1);
  expect(invLogs[0].result).toBe('denied');
  expect(invLogs[0].reason).toBe('INV_UNVERIFIED');
});
