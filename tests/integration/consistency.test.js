/**
 * T063 集成测试：跨函数竞争的事务一致性（NFR-004）。
 * 组合 activity/task/close 的 action，验证范围变更与关闭/取消竞争的原子性：
 * 范围变更先成功则关闭依据新集合重算；关闭先成功则拒绝原范围变更；
 * 取消先成功则关闭不重复、变更被拒。
 */

const taskActions = require('../../cloudfunctions/task/logic').actions;
const activityActions = require('../../cloudfunctions/activity/logic').actions;
const closeActions = require('../../cloudfunctions/close/logic').actions;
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
      _id: 'staff',
      name: '干事',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
  ];
  return new FakeStore(
    Object.assign(
      {},
      {
        members,
        wechatBindings,
        activities: [],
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

const ACCEPTED_ACTIVITY = {
  _id: 'act1',
  type: 'original',
  reviewStatus: 'accepted',
  majorChangeStatus: 'none',
  closeStatus: 'open',
  firstPublishedAt: new Date('2026-10-01T00:00:00Z')
};

test('范围变更先成功：关闭依据新集合重算，不全完成不关闭（NFR-004）', async () => {
  const store = seed({
    activities: [ACCEPTED_ACTIVITY],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        required: true,
        publishStatus: 'published',
        status: 'done'
      }
    ]
  });

  const t2 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄像',
    category: 'video',
    deliverables: ['raw_video'],
    mode: 'assigned',
    quota: 1
  });
  // 范围变更整体生效：加入 t2 后集合含 t1(done)+t2(未完成)。
  await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
    activityId: 'act1',
    added: [t2.taskId],
    reason: '补充摄像范围'
  });
  const r1 = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(r1.closed).toBe(false); // t2 未完成，不关闭

  // t2 完成后：重算并关闭。
  await store.update('tasks', t2.taskId, { status: 'done' });
  const r2 = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(r2.closed).toBe(true);
  expect((await store.get('activities', 'act1')).closeStatus).toBe('closed');
});

test('关闭先成功：拒绝原范围变更且原范围不变（整体原子）', async () => {
  const store = seed({
    activities: [ACCEPTED_ACTIVITY],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        required: true,
        publishStatus: 'published',
        status: 'done'
      }
    ]
  });

  const t2 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄像',
    category: 'video',
    deliverables: ['raw_video'],
    mode: 'assigned',
    quota: 1
  });

  const closeRes = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(closeRes.closed).toBe(true);

  await expect(
    runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      added: [t2.taskId],
      reason: '追加'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });

  // 活动仍关闭，t2 仍为草稿（未因半套变更而发布）。
  expect((await store.get('activities', 'act1')).closeStatus).toBe('closed');
  expect((await store.get('tasks', t2.taskId)).publishStatus).toBe('draft');
});

test('取消先成功：关闭判定不重复关闭，范围变更被拒', async () => {
  const store = seed({
    activities: [ACCEPTED_ACTIVITY],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        required: true,
        publishStatus: 'published',
        status: 'done'
      }
    ]
  });

  await runAction(activityActions, store, 'admin-openid', 'activity.cancelActivity', {
    activityId: 'act1',
    reason: '外部取消'
  });

  const closeRes = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(closeRes.closed).toBe(false); // 取消不重复关闭

  await expect(
    runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      removed: ['t1'],
      reason: '调整'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });

  expect((await store.get('activities', 'act1')).closeStatus).toBe('cancelled');
});
