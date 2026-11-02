/**
 * T049 契约测试：行政直接取消活动并保留历史（CL-006、ACT-006/007、NFR-004/006、SC-007）。
 * 覆盖：取消标终态、停止未完成任务、保留已完成事实、终态待退出申请、
 *       取消与关闭竞争互斥、取消后认领/正式提交不生效、取消不重开、越权拒绝。
 */

const activityActions = require('../../cloudfunctions/activity/logic').actions;
const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const claimActions = require('../../cloudfunctions/claim/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(over = {}) {
  const members = [
    {
      _id: 'admin',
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
      _id: 'staff1',
      name: '干事甲',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    },
    {
      _id: 'staff2',
      name: '干事乙',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' },
    { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' }
  ];
  return new FakeStore(
    Object.assign(
      {},
      {
        members,
        wechatBindings,
        activities: [],
        activityDecisions: [],
        tasks: [],
        taskParticipants: [],
        exitRequests: [],
        submissions: [],
        teacherReviews: [],
        notifications: [],
        auditLogs: []
      },
      over || {}
    )
  );
}

function activity(id, closeStatus = 'open') {
  return {
    _id: id,
    type: 'original',
    reviewStatus: 'accepted',
    majorChangeStatus: 'none',
    closeStatus
  };
}

// 一场已开展的活动：t1 已完成（成片）、t2 执行中（摄影），含参与、待退出申请与已完成成果。
function seedCancel() {
  return seed({
    activities: [activity('act1')],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '成片',
        category: 'editing',
        deliverables: ['edited_video'],
        mode: 'assigned',
        required: true,
        quota: 1,
        publishStatus: 'published',
        status: 'done',
        deliverOwnerId: 'staff1'
      },
      {
        _id: 't2',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        required: true,
        quota: 1,
        publishStatus: 'published',
        status: 'executing',
        deliverOwnerId: 'staff2'
      }
    ],
    taskParticipants: [
      { _id: 'p1', taskId: 't1', memberId: 'staff1', state: 'active', isDeliverOwner: true },
      { _id: 'p2', taskId: 't2', memberId: 'staff2', state: 'active', isDeliverOwner: true }
    ],
    exitRequests: [
      {
        _id: 'e1',
        taskId: 't2',
        memberId: 'staff2',
        status: 'pending',
        reason: '冲突',
        decidedBy: null,
        decidedAt: null
      }
    ],
    submissions: [
      {
        _id: 's1',
        taskId: 't1',
        version: 1,
        contributorId: null,
        submittedById: 'staff1',
        content: null,
        status: 'done',
        parentVersionId: null
      }
    ]
  });
}

test('行政取消：标终态、停止未完成、保留已完成、终态待退出、通知与审计留痕', async () => {
  const store = seedCancel();
  await runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '外部取消'
  });

  const a = await store.get('activities', 'act1');
  expect(a.closeStatus).toBe('cancelled');
  expect(a.cancelledAt).toBeTruthy();

  // 已完成任务保留完成事实（状态与完成时责任人不变）。
  const t1 = await store.get('tasks', 't1');
  expect(t1.status).toBe('done');
  expect(t1.deliverOwnerId).toBe('staff1');
  // 未完成任务停止：交付责任人清空。
  const t2 = await store.get('tasks', 't2');
  expect(t2.deliverOwnerId).toBeNull();

  // 参与记录全部转 ended_by_cancel，历史（成员/参与事实）保留。
  expect((await store.get('taskParticipants', 'p1')).state).toBe('ended_by_cancel');
  expect((await store.get('taskParticipants', 'p2')).state).toBe('ended_by_cancel');

  // 待退出申请因取消结束。
  expect((await store.get('exitRequests', 'e1')).status).toBe('ended_by_cancel');

  // 已完成成果保留。
  expect((await store.get('submissions', 's1')).status).toBe('done');

  // CL-008：通知行政、影像负责人和受影响成员，同事件按接收人去重。
  const notifs = await store.find('notifications', { eventId: 'activity-cancel:act1' });
  expect(notifs.map((n) => n.recipientId).sort()).toEqual([
    'admin',
    'director',
    'staff1',
    'staff2'
  ]);

  // 审计只追加留痕。
  expect(
    await store.findOne('auditLogs', { type: 'activity_cancel', objectId: 'act1' })
  ).toBeTruthy();
});

test('关闭先成功不能再取消（US07-AC04、CL-006）', async () => {
  const store = seed({ activities: [activity('act1', 'closed')] });
  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
      activityId: 'act1',
      reason: '取消'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
});

test('取消不重开：已取消活动再次取消被拒绝（SC-007）', async () => {
  const store = seedCancel();
  await runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '取消'
  });
  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
      activityId: 'act1',
      reason: '再来'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
});

test('取消后正式提交不生效（US07-AC04）', async () => {
  const store = seed({
    activities: [activity('act1')],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '成片',
        category: 'editing',
        deliverables: ['edited_video'],
        mode: 'assigned',
        required: true,
        quota: 1,
        publishStatus: 'published',
        status: 'director_review',
        deliverOwnerId: 'staff1'
      }
    ],
    taskParticipants: [
      { _id: 'p1', taskId: 't1', memberId: 'staff1', state: 'active', isDeliverOwner: true }
    ]
  });
  await runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '取消'
  });
  await expect(
    runAction(deliveryActions, store, 'staff1-openid', 'delivery.finalSubmit', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });
});

test('取消后认领不生效（不再开放名额，US07-AC03/AC04）', async () => {
  const store = seed({
    activities: [activity('act1')],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        required: true,
        quota: 2,
        publishStatus: 'published',
        status: 'pending_exec',
        deliverOwnerId: null
      }
    ]
  });
  await runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '取消'
  });
  await expect(
    runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
});

test('仅行政可取消，负责人与干事无权（ACT-006）', async () => {
  const store = seedCancel();
  await expect(
    runAction(activityActions, store, 'director-openid', 'activity.cancelActivity', {
      activityId: 'act1',
      reason: 'x'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    runAction(activityActions, store, 'staff1-openid', 'activity.cancelActivity', {
      activityId: 'act1',
      reason: 'x'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  // 未被以上越权尝试改动。
  expect((await store.get('activities', 'act1')).closeStatus).toBe('open');
});
