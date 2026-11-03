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

// ---------------------------------------------------------------------------
// CR-004 补充工作承接通知（CR004-FR-011，AC15～AC16，CV14）
// ---------------------------------------------------------------------------

async function seedWithStaff() {
  const store = seed({ activities: [closedActivity('act1')] });
  await store.setDoc('members', 'staff2', {
    name: '干事2',
    department: 'image',
    roles: [ROLES.IMAGE_STAFF],
    status: 'active'
  });
  await store.setDoc('members', 'staffOff', {
    name: '停用干事',
    department: 'image',
    roles: [ROLES.IMAGE_STAFF],
    status: 'disabled'
  });
  return store;
}

async function createSupplement(store) {
  const r = await runAction(supplementActions, store, 'admin-openid', 'supplement.create', {
    originActivityId: 'act1',
    requirement: '补拍'
  });
  return r.supplementActivityId;
}

describe('CR-004 补充工作承接通知', () => {
  test('CV14：开放认领承接后通知全部有效干事（停用排除），摘要含补充活动与任务', async () => {
    const store = await seedWithStaff();
    const supId = await createSupplement(store);
    const r = await runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
      supplementActivityId: supId,
      taskSpec: taskSpec({ mode: 'open_claim', quota: 2 })
    });
    const notifs = await store.find('notifications', { type: 'task_published' });
    expect(notifs.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2']);
    for (const n of notifs) {
      expect(n.eventId).toBe('task_published:' + supId);
      expect(n.summary).toEqual({
        activityId: supId,
        activityName: '原活动',
        taskIds: [r.taskId],
        taskNames: ['补充摄影']
      });
    }
    // 原有承接通知保持不变。
    const accepted = await store.find('notifications', { type: 'supplement_accepted' });
    expect(accepted.map((n) => n.recipientId)).toEqual(['admin']);
  });

  test('CV14：直接分派承接不发全员通知，supplement_accepted 保持', async () => {
    const store = await seedWithStaff();
    const supId = await createSupplement(store);
    await runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
      supplementActivityId: supId,
      taskSpec: taskSpec()
    });
    expect(await store.find('notifications', { type: 'task_published' })).toEqual([]);
    const accepted = await store.find('notifications', { type: 'supplement_accepted' });
    expect(accepted.map((n) => n.recipientId)).toEqual(['admin']);
  });

  test('CV14：重复承接被拒绝，通知不重复', async () => {
    const store = await seedWithStaff();
    const supId = await createSupplement(store);
    const args = { supplementActivityId: supId, taskSpec: taskSpec({ mode: 'open_claim' }) };
    await runAction(supplementActions, store, 'director-openid', 'supplement.accept', args);
    await expect(
      runAction(supplementActions, store, 'director-openid', 'supplement.accept', args)
    ).rejects.toMatchObject({ code: 'ACT_BAD_STATE' });
    expect((await store.find('notifications', { type: 'task_published' })).length).toBe(2);
    expect((await store.find('notifications', { type: 'supplement_accepted' })).length).toBe(1);
  });

  test('CV14：承接失败（任务字段非法）整体回滚，不留下任何承接或发布通知', async () => {
    const store = await seedWithStaff();
    const supId = await createSupplement(store);
    await expect(
      runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
        supplementActivityId: supId,
        taskSpec: taskSpec({ mode: 'open_claim', quota: 0 })
      })
    ).rejects.toMatchObject({ code: 'GEN_INVALID' });
    expect(await store.find('notifications', { type: 'task_published' })).toEqual([]);
    expect(await store.find('notifications', { type: 'supplement_accepted' })).toEqual([]);
    expect(await store.find('tasks', { activityId: supId })).toEqual([]);
    expect((await store.get('activities', supId)).reviewStatus).toBe('pending_review');
  });

  test('CV14：原活动被重新打开时承接失败，不留下通知', async () => {
    const store = await seedWithStaff();
    const supId = await createSupplement(store);
    await store.update('activities', 'act1', { closeStatus: 'open' });
    await expect(
      runAction(supplementActions, store, 'director-openid', 'supplement.accept', {
        supplementActivityId: supId,
        taskSpec: taskSpec({ mode: 'open_claim' })
      })
    ).rejects.toMatchObject({ code: 'ACT_NOT_CLOSED' });
    expect(await store.find('notifications', { type: 'task_published' })).toEqual([]);
  });
});
