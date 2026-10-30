/**
 * R07/R08 回归测试：提交版本与终态/范围守卫。
 * - 旧最终版本不可审核，重交后只有当前版本可完成；
 * - 取消、移出范围、活动关闭后不得恢复执行或改变完成历史；
 * - 已完成任务不可再认领。
 */

const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const taskActions = require('../../cloudfunctions/task/logic').actions;
const activityActions = require('../../cloudfunctions/activity/logic').actions;
const claimActions = require('../../cloudfunctions/claim/logic').actions;
const memberActions = require('../../cloudfunctions/member/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');
const { cropDoc } = require('../../cloudfunctions/_shared/permission');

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
        activities: [
          {
            _id: 'act1',
            type: 'original',
            name: '拍摄',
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
        taskParticipants: [
          { _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active', isDeliverOwner: true }
        ],
        submissions: []
      },
      over
    )
  );
}

test('R07：重交产生新版本并取代旧版本，旧版本不可审核完成', async () => {
  const store = seed();
  const v1 = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });
  const v2 = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });

  const task = await store.get('tasks', 't1');
  expect(task.currentFinalSubmissionId).toBe(v2.submissionId);
  expect((await store.get('submissions', v1.submissionId)).status).toBe('superseded');

  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
      submissionId: v1.submissionId,
      result: 'approve'
    })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });

  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: v2.submissionId,
    result: 'approve'
  });
  expect((await store.get('tasks', 't1')).status).toBe('done');
  expect((await store.get('activities', 'act1')).closeStatus).toBe('closed');
});

test('R08：取消活动后不得再审核完成旧提交', async () => {
  const store = seed();
  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });
  await runAction(activityActions, store, 'office-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '活动取消'
  });

  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
      submissionId: sub.submissionId,
      result: 'approve'
    })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });
  expect((await store.get('tasks', 't1')).status).not.toBe('done');
  expect((await store.get('activities', 'act1')).closeStatus).toBe('cancelled');
});

test('R08：任务移出范围后旧提交不可审核', async () => {
  const store = seed();
  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });
  await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
    activityId: 'act1',
    added: [],
    removed: ['t1'],
    reason: '移出范围'
  });

  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
      submissionId: sub.submissionId,
      result: 'approve'
    })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });
  expect((await store.get('tasks', 't1')).publishStatus).toBe('removed_from_scope');
});

test('R08：活动关闭后成员不能继续反馈进度', async () => {
  const store = seed();
  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 't1'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: sub.submissionId,
    result: 'approve'
  });
  expect((await store.get('activities', 'act1')).closeStatus).toBe('closed');

  await expect(
    runAction(deliveryActions, store, 'staff-openid', 'delivery.reportProgress', {
      taskId: 't1',
      status: 'executing'
    })
  ).rejects.toMatchObject({ code: 'DEL_BAD_STATE' });
});

test('R08：已完成任务不可再被认领', async () => {
  const store = seed({
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1,
        publishStatus: 'published',
        status: 'done',
        required: true,
        deliverOwnerId: null,
        firstPublishedAt: new Date(),
        activeParticipantMemberIds: [],
        allTimeParticipantMemberIds: []
      }
    ],
    taskParticipants: []
  });

  await expect(
    runAction(claimActions, store, 'staff-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
});

test('R17：负责人/行政可按姓名读取成员列表用于分派，干事仍被拒绝', async () => {
  const store = seed();
  const asDirector = await runAction(
    memberActions,
    store,
    'director-openid',
    'member.listMembers',
    {}
  );
  expect(asDirector.members.length).toBe(3);
  expect(asDirector.members[0].name).toBeTruthy();
  expect(asDirector.members[0].disabledReason).toBeUndefined();

  const asOffice = await runAction(memberActions, store, 'office-openid', 'member.listMembers', {});
  expect(asOffice.members.length).toBe(3);

  await expect(
    runAction(memberActions, store, 'staff-openid', 'member.listMembers', {})
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('R06：干事任务字段保留 _id 与责任标记，且不放开敏感字段', () => {
  const task = {
    _id: 't1',
    activityId: 'act1',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'open_claim',
    quota: 2,
    status: 'executing',
    publishStatus: 'published',
    deliverOwnerId: 'staff',
    createdBy: 'director',
    internalNote: '敏感'
  };
  const cropped = cropDoc([ROLES.IMAGE_STAFF], 'task', task);
  expect(cropped._id).toBe('t1');
  expect(cropped.activityId).toBe('act1');
  expect(cropped.deliverOwnerId).toBe('staff');
  expect(cropped.createdBy).toBeUndefined();
  expect(cropped.internalNote).toBeUndefined();
});
