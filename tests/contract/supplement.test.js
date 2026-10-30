/**
 * T057 契约测试：已关闭活动的独立关联补充工作（SUP-001~005、CL-011、SC-008）。
 * 覆盖：已关闭原活动录入补充需求不重开、未关闭/不存在拒绝、负责人承接后发布任务、
 *       未承接不发布、越权拒绝，以及全程不改变原活动的关闭状态与完成时间。
 */

const supplementActions = require('../../cloudfunctions/supplement/logic').actions;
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

const CLOSED_AT = new Date('2026-10-01T10:00:00Z');

function closedActivity(id, extra = {}) {
  return Object.assign(
    {
      _id: id,
      type: 'original',
      name: '原活动',
      reviewStatus: 'accepted',
      majorChangeStatus: 'none',
      closeStatus: 'closed',
      closedAt: CLOSED_AT
    },
    extra || {}
  );
}

function taskSpec(over = {}) {
  return Object.assign(
    { name: '补充摄影', category: 'photo', deliverables: ['photo'], mode: 'assigned', quota: 1 },
    over || {}
  );
}

test('已关闭原活动可录入补充需求：独立关联且不重开原活动（SUP-001/002）', async () => {
  const store = seed({ activities: [closedActivity('act1')] });
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '追加一次拍摄'
  });

  expect(r.supplementActivityId).toBeTruthy();
  const sup = await store.get('activities', r.supplementActivityId);
  expect(sup.type).toBe('supplement');
  expect(sup.originActivityId).toBe('act1');
  expect(sup.mediaRequirement).toBe('追加一次拍摄');
  expect(sup.reviewStatus).toBe('pending_review');
  expect(sup.closeStatus).toBe('open');

  // 原活动关闭状态与完成时间完全不变（SC-008）。
  const origin = await store.get('activities', 'act1');
  expect(origin.closeStatus).toBe('closed');
  expect(origin.closedAt).toEqual(CLOSED_AT);
});

test('未关闭原活动不可录入补充需求（ACT_NOT_CLOSED）', async () => {
  const store = seed({
    activities: [closedActivity('act1', { closeStatus: 'open', closedAt: null })]
  });
  await expect(
    runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
      originActivityId: 'act1',
      requirement: 'x'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_CLOSED' });
});

test('原活动不存在则拒绝（GEN_INVALID）', async () => {
  const store = seed();
  await expect(
    runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
      originActivityId: 'nope',
      requirement: 'x'
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });
});

test('负责人承接并发布补充任务，原活动完成时间不变（SUP-003/004/005）', async () => {
  const store = seed({ activities: [closedActivity('act1')] });
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '补拍'
  });
  const accept = await runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
    supplementActivityId: r.supplementActivityId,
    taskSpec: taskSpec()
  });

  expect(accept.taskId).toBeTruthy();
  const task = await store.get('tasks', accept.taskId);
  expect(task.activityId).toBe(r.supplementActivityId);
  expect(task.publishStatus).toBe('published');
  expect(task.name).toBe('补充摄影');

  const sup = await store.get('activities', r.supplementActivityId);
  expect(sup.reviewStatus).toBe('accepted');
  expect(sup.firstPublishedAt).toBeTruthy();

  // 原活动仍关闭、完成时间不变（SC-008）。
  const origin = await store.get('activities', 'act1');
  expect(origin.closeStatus).toBe('closed');
  expect(origin.closedAt).toEqual(CLOSED_AT);

  // 承接决定通知录入行政成员（spec 通知规则）。
  const notifs = await store.find('notifications', {
    eventId: 'supplement-accept:' + r.supplementActivityId
  });
  expect(notifs.map((n) => n.recipientId)).toEqual(['admin']);
});

test('未承接不发布执行任务（US09-AC02）', async () => {
  const store = seed({ activities: [closedActivity('act1')] });
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '补拍'
  });
  const tasks = await store.find('tasks', { activityId: r.supplementActivityId });
  expect(tasks.length).toBe(0);
  expect((await store.get('activities', r.supplementActivityId)).reviewStatus).toBe(
    'pending_review'
  );
});

test('行政与干事不能承接补充需求（AUTH_DENIED）', async () => {
  const store = seed({ activities: [closedActivity('act1')] });
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '补拍'
  });
  await expect(
    runAction(supplementActions, store, 'admin-openid', 'supplement.accept', {
      supplementActivityId: r.supplementActivityId,
      taskSpec: taskSpec()
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    runAction(supplementActions, store, 'staff-openid', 'supplement.accept', {
      supplementActivityId: r.supplementActivityId,
      taskSpec: taskSpec()
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  // 未被越权改动。
  expect((await store.get('activities', r.supplementActivityId)).reviewStatus).toBe(
    'pending_review'
  );
});

test('非待承接状态不可重复承接（ACT_BAD_STATE）', async () => {
  const store = seed({ activities: [closedActivity('act1')] });
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '补拍'
  });
  await runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
    supplementActivityId: r.supplementActivityId,
    taskSpec: taskSpec()
  });
  await expect(
    runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
      supplementActivityId: r.supplementActivityId,
      taskSpec: taskSpec()
    })
  ).rejects.toMatchObject({ code: 'ACT_BAD_STATE' });
});
