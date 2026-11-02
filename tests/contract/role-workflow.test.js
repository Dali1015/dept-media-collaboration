const { ROLES } = require('../../cloudfunctions/_shared/constants');
const { seed, call, fields, invitation } = require('../helpers/role-workflow');

test.each([
  ['owner', 'manageMembers'],
  ['office', 'manageActivities'],
  ['director', 'manageTasks'],
  ['staff', 'executeTasks']
])('CR002-FR-001: %s 登录返回可信本人身份与对应能力', async (actor, capability) => {
  const profile = await call(seed(), actor, 'auth.login', { roles: [ROLES.ADMIN] });
  expect(profile.bound).toBe(true);
  expect(profile.memberId).toBe(actor);
  expect(profile.capabilities[capability]).toBe(true);
  expect(profile).not.toHaveProperty('openid');
  expect(profile).not.toHaveProperty('bindingOpenid');
});

test('CR002-FR-001/002: profile 每次使用当前角色，不保留旧权限', async () => {
  const store = seed();
  expect((await call(store, 'staff', 'auth.profile')).capabilities.executeTasks).toBe(true);
  await store.update('members', 'staff', { roles: [ROLES.ADMIN_DEPARTMENT] });
  const profile = await call(store, 'staff', 'auth.profile');
  expect(profile.capabilities.executeTasks).toBe(false);
  expect(profile.capabilities.manageActivities).toBe(true);
  await expect(call(store, 'staff', 'claim.claimTask', { taskId: 'open' })).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
});

test('CR002-FR-003: 历史其他 admin 不能发码，唯一所有者可以', async () => {
  const store = seed();
  await expect(
    call(store, 'otherAdmin', 'auth.issueInvitation', invitation())
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  expect((await call(store, 'owner', 'auth.issueInvitation', invitation())).token).toBeTruthy();
});

test('CR002-FR-003: 缺少所有者记录时拒绝管理员权限', async () => {
  await expect(
    call(seed({ configs: [] }), 'owner', 'member.createMember', {
      name: '新成员',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF]
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-003: 普通建档和角色调整不能授予新管理员', async () => {
  const store = seed();
  await expect(
    call(store, 'owner', 'member.createMember', {
      name: '新管理员',
      department: 'office',
      roles: [ROLES.ADMIN]
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    call(store, 'owner', 'member.updateMember', { memberId: 'staff', roles: [ROLES.ADMIN] })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-004: 同一微信并发使用两个不同成员邀请只成功一次', async () => {
  const store = seed();
  const one = await call(store, 'owner', 'auth.issueInvitation', invitation('target'));
  const two = await call(store, 'owner', 'auth.issueInvitation', invitation('target2'));
  const results = await Promise.allSettled([
    call(store, 'target', 'auth.bindInvitation', { token: one.token }),
    call(store, 'target', 'auth.bindInvitation', { token: two.token })
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const members = await store.find('members', { bindingOpenid: 'wx-target' });
  expect(members).toHaveLength(1);
});

test('CR002-FR-005: 行政从创建、编辑和补充接口都不能写指导字段', async () => {
  const store = seed();
  await expect(
    call(store, 'office', 'activity.createActivity', { ...fields, guidanceTypeId: 'type' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    call(store, 'office', 'activity.updateActivity', {
      activityId: 'act',
      fields: { guidanceTypeId: 'type' }
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    call(store, 'office', 'supplement.create', {
      originActivityId: 'act',
      requirement: '补拍',
      guidanceTypeId: 'type'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-005/006: 行政正常发布内容，负责人独立选择模板', async () => {
  const store = seed();
  const created = await call(store, 'office', 'activity.createActivity', fields);
  await call(store, 'office', 'activity.submitReview', { activityId: created.activityId });
  await call(store, 'director', 'activity.reviewDecision', {
    activityId: created.activityId,
    decision: 'accept'
  });
  await expect(
    call(store, 'office', 'activity.selectGuidanceTemplate', {
      activityId: created.activityId,
      templateId: 'template'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await call(store, 'director', 'activity.selectGuidanceTemplate', {
    activityId: created.activityId,
    templateId: 'template'
  });
  const activity = await store.get('activities', created.activityId);
  expect(activity.guidanceTypeId).toBe('type');
  expect(activity.guidanceTemplateId).toBe('template');
  const task = await call(store, 'director', 'task.createTask', {
    activityId: created.activityId,
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'open_claim',
    quota: 3
  });
  await call(store, 'director', 'task.publishFirstFullSet', {
    activityId: created.activityId,
    taskIds: [task.taskId]
  });
  expect((await store.get('taskGuidanceSnapshots', task.taskId)).templateId).toBe('template');
});

test('CR002-FR-006: 所选模板失效时发布失败且不产生快照，不静默换模板', async () => {
  const store = seed();
  await call(store, 'director', 'activity.selectGuidanceTemplate', {
    activityId: 'act',
    templateId: 'template'
  });
  const task = await call(store, 'director', 'task.createTask', {
    activityId: 'act',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'assigned',
    quota: 2
  });
  await store.update('guidanceTemplates', 'template', { status: 'disabled' });
  await expect(
    call(store, 'director', 'task.publishFirstFullSet', {
      activityId: 'act',
      taskIds: [task.taskId]
    })
  ).rejects.toMatchObject({ code: 'GUIDE_BAD_STATE' });
  expect((await store.get('tasks', task.taskId)).publishStatus).toBe('draft');
  expect(await store.get('taskGuidanceSnapshots', task.taskId)).toBeNull();
});

test('CR002-FR-007: 纯负责人通过真实成员列表的数据能完成分派', async () => {
  const store = seed();
  const member = (await call(store, 'director', 'member.listMembers')).members.find(
    (m) => m.name === 'staff'
  );
  expect(member._id).toBe('staff');
  expect(member).not.toHaveProperty('bindingOpenid');
  await call(store, 'director', 'task.assignParticipant', {
    taskId: 'assigned',
    memberId: member._id
  });
  expect((await store.get('tasks', 'assigned')).activeParticipantMemberIds).toContain('staff');
});

test('CR002-FR-007: 已完成任务不能新增分派', async () => {
  const store = seed();
  await store.update('tasks', 'assigned', { status: 'done' });
  await expect(
    call(store, 'director', 'task.assignParticipant', { taskId: 'assigned', memberId: 'staff' })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
});

test('CR002-FR-008: 行政只读任务，干事可报名但不能创建或分派', async () => {
  const store = seed();
  const office = (await call(store, 'office', 'task.list')).tasks.find((t) => t._id === 'open');
  expect(office.viewer.canClaim).toBe(false);
  expect(office.viewer.canAssign).toBe(false);
  let task = (await call(store, 'staff', 'task.list')).tasks.find((t) => t._id === 'open');
  expect(task.activityName).toBe('中心活动');
  expect(task.viewer.canClaim).toBe(true);
  await call(store, 'staff', 'claim.claimTask', { taskId: 'open' });
  task = (await call(store, 'staff', 'task.list')).tasks.find((t) => t._id === 'open');
  expect(task.viewer.canClaim).toBe(false);
  expect(task.viewer.isParticipant).toBe(true);
  await expect(
    call(store, 'staff', 'task.assignParticipant', { taskId: 'assigned', memberId: 'staff2' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-010: 认领和退出申请均通知负责人，通知查询仍隔离本人', async () => {
  const store = seed();
  await call(store, 'staff', 'claim.claimTask', { taskId: 'open' });
  await call(store, 'staff', 'claim.requestExit', { taskId: 'open', reason: '时间冲突' });
  const director = (await call(store, 'director', 'notify.list')).items;
  expect(director.some((n) => n.type === 'task_claimed')).toBe(true);
  expect(director.some((n) => n.type === 'exit_requested')).toBe(true);
  expect(director.every((n) => n.recipientId === 'director')).toBe(true);
  expect((await call(store, 'office', 'notify.list')).items).toHaveLength(0);
});

test('CR002-FR-010: 活动提交通知负责人，审核结果通知行政', async () => {
  const store = seed();
  const created = await call(store, 'office', 'activity.createActivity', fields);
  await call(store, 'office', 'activity.submitReview', { activityId: created.activityId });
  expect(
    (await call(store, 'director', 'notify.list')).items.some(
      (n) => n.type === 'activity_submitted'
    )
  ).toBe(true);
  await call(store, 'director', 'activity.reviewDecision', {
    activityId: created.activityId,
    decision: 'accept'
  });
  expect(
    (await call(store, 'office', 'notify.list')).items.some((n) => n.type === 'activity_reviewed')
  ).toBe(true);
});

test('CR002-FR-009: 负责人完整安排补充任务，原活动关闭时间与快照不变', async () => {
  const store = seed();
  const closedAt = new Date('2026-10-31T12:00:00Z');
  await store.update('activities', 'act', { closeStatus: 'closed', closedAt });
  const created = await call(store, 'office', 'supplement.create', {
    originActivityId: 'act',
    requirement: '补拍集体合影'
  });
  await call(store, 'director', 'activity.selectGuidanceTemplate', {
    activityId: created.supplementActivityId,
    templateId: 'template'
  });
  const result = await call(store, 'director', 'supplement.accept', {
    supplementActivityId: created.supplementActivityId,
    taskSpec: {
      name: '补拍',
      category: 'photo',
      deliverables: ['photo'],
      quota: 4,
      mode: 'open_claim'
    }
  });
  expect(await store.get('tasks', result.taskId)).toMatchObject({
    quota: 4,
    mode: 'open_claim',
    publishStatus: 'published'
  });
  expect(await store.get('activities', 'act')).toMatchObject({ closeStatus: 'closed', closedAt });
  expect((await store.get('taskGuidanceSnapshots', result.taskId)).templateId).toBe('template');
});

test('CR002-FR-006: 后续选择不覆盖已发布任务指导，可明确选择不配置', async () => {
  const store = seed();
  await call(store, 'director', 'activity.selectGuidanceTemplate', {
    activityId: 'act',
    templateId: 'template'
  });
  const one = await call(store, 'director', 'task.createTask', {
    activityId: 'act',
    name: '一',
    category: 'photo',
    deliverables: ['photo'],
    quota: 1
  });
  await call(store, 'director', 'task.publishFirstFullSet', {
    activityId: 'act',
    taskIds: [one.taskId]
  });
  const snapshot = await store.get('taskGuidanceSnapshots', one.taskId);
  await call(store, 'director', 'activity.selectGuidanceTemplate', {
    activityId: 'act',
    templateId: null
  });
  expect(await store.get('taskGuidanceSnapshots', one.taskId)).toEqual(snapshot);
  const two = await call(store, 'director', 'task.createTask', {
    activityId: 'act',
    name: '二',
    category: 'photo',
    deliverables: ['photo'],
    quota: 1
  });
  await call(store, 'director', 'task.changeScope', {
    activityId: 'act',
    added: [two.taskId],
    reason: '增加补拍'
  });
  expect(await store.get('taskGuidanceSnapshots', two.taskId)).toMatchObject({
    matched: false,
    reason: 'no_type'
  });
});

test('CR002-FR-005: 行政不能通过重大变更走旁路改指导', async () => {
  await expect(
    call(seed(), 'office', 'activity.submitMajorChange', {
      activityId: 'act',
      before: {},
      after: { guidanceTemplateId: 'template' },
      reason: '伪造'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-010: 新一次加入有新通知，重复请求没有第二条', async () => {
  const store = seed();
  await call(store, 'staff', 'claim.claimTask', { taskId: 'open' });
  await expect(call(store, 'staff', 'claim.claimTask', { taskId: 'open' })).rejects.toMatchObject({
    code: 'CLAIM_DUP'
  });
  const request = await call(store, 'staff', 'claim.requestExit', {
    taskId: 'open',
    reason: '冲突'
  });
  await call(store, 'director', 'claim.reviewExit', {
    exitRequestId: request.exitRequestId,
    decision: 'approved'
  });
  await call(store, 'staff', 'claim.claimTask', { taskId: 'open' });
  expect(
    await store.find('notifications', { recipientId: 'staff', type: 'task_claimed' })
  ).toHaveLength(2);
  expect(
    await store.find('notifications', { recipientId: 'director', type: 'task_claimed' })
  ).toHaveLength(2);
});

test('CR002-FR-010: 活动重审与重大变更各轮次通知不被旧事件吞掉', async () => {
  const store = seed();
  const activityId = (await call(store, 'office', 'activity.createActivity', fields)).activityId;
  await call(store, 'office', 'activity.submitReview', { activityId });
  await call(store, 'director', 'activity.reviewDecision', {
    activityId,
    decision: 'need_more',
    reason: '补充时间'
  });
  await call(store, 'office', 'activity.submitReview', { activityId });
  await call(store, 'director', 'activity.reviewDecision', { activityId, decision: 'accept' });
  expect(
    await store.find('notifications', { recipientId: 'director', type: 'activity_submitted' })
  ).toHaveLength(2);
  await call(store, 'office', 'activity.submitMajorChange', {
    activityId,
    before: { place: fields.place },
    after: { place: '会议室' },
    reason: '场地变更'
  });
  await call(store, 'director', 'activity.reviewMajorChange', { activityId, decision: 'approved' });
  expect(
    await store.find('notifications', { recipientId: 'director', type: 'major_change_requested' })
  ).toHaveLength(1);
  expect(
    await store.find('notifications', { recipientId: 'office', type: 'major_change_reviewed' })
  ).toHaveLength(1);
});

test('CR002-FR-010: 人员调整通知移出和加入者；取消通知行政、负责人和当前成员', async () => {
  const store = seed();
  await call(store, 'director', 'task.assignParticipant', {
    taskId: 'assigned',
    memberId: 'staff'
  });
  await call(store, 'director', 'task.adjustParticipant', {
    taskId: 'assigned',
    removeMemberId: 'staff',
    addMemberId: 'staff2',
    newDeliverOwnerId: 'staff2',
    reason: '替班'
  });
  expect(
    await store.find('notifications', { recipientId: 'staff', type: 'task_adjusted' })
  ).toHaveLength(1);
  expect(
    await store.find('notifications', { recipientId: 'staff2', type: 'task_adjusted' })
  ).toHaveLength(1);
  await call(store, 'office', 'activity.cancelActivity', {
    activityId: 'act',
    reason: '主办方取消'
  });
  for (const recipientId of ['office', 'director', 'staff2'])
    expect(
      await store.find('notifications', { recipientId, type: 'activity_cancelled' })
    ).toHaveLength(1);
});

test('CR002-FR-010: 成果审核通知当前成员及负责人，行政不能专业登记', async () => {
  const { runAction } = require('../../cloudfunctions/_shared/dispatch');
  const actions = require('../../cloudfunctions/delivery/logic').actions;
  const store = seed();
  await call(store, 'director', 'task.assignParticipant', {
    taskId: 'assigned',
    memberId: 'staff'
  });
  await call(store, 'director', 'task.assignParticipant', {
    taskId: 'assigned',
    memberId: 'staff2'
  });
  const result = await runAction(actions, store, 'wx-staff', 'delivery.finalSubmit', {
    taskId: 'assigned'
  });
  await runAction(actions, store, 'wx-director', 'delivery.reviewDeliverable', {
    submissionId: result.submissionId,
    result: 'approve'
  });
  for (const recipientId of ['staff', 'staff2', 'director'])
    expect(
      await store.find('notifications', { recipientId, type: 'deliverable_reviewed' })
    ).toHaveLength(1);
  await expect(
    runAction(actions, store, 'wx-office', 'delivery.appendHistoricalContribution', {
      taskId: 'assigned',
      contributorId: 'staff',
      content: { note: '越权' }
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('CR002-FR-009: 已取消补充需求不能再承接或选择指导', async () => {
  const store = seed();
  await store.update('activities', 'act', { closeStatus: 'closed' });
  const supplement = await call(store, 'office', 'supplement.create', {
    originActivityId: 'act',
    requirement: '补拍'
  });
  await call(store, 'office', 'activity.cancelActivity', {
    activityId: supplement.supplementActivityId,
    reason: '无需补拍'
  });
  await expect(
    call(store, 'director', 'supplement.accept', {
      supplementActivityId: supplement.supplementActivityId,
      taskSpec: { name: '补拍', category: 'photo', deliverables: ['photo'], quota: 1 }
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
  await expect(
    call(store, 'director', 'activity.selectGuidanceTemplate', {
      activityId: supplement.supplementActivityId,
      templateId: 'template'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
});

test('CR002-FR-010: 通知保存失败时活动提交整体回滚，不留下假成功状态', async () => {
  const store = seed();
  const activityId = (await call(store, 'office', 'activity.createActivity', fields)).activityId;
  const transaction = store.runTransaction.bind(store);
  store.runTransaction = (operation) =>
    transaction((tx) => {
      const setDoc = tx.setDoc.bind(tx);
      tx.setDoc = (collection, id, data) => {
        if (collection === 'notifications') throw new Error('offline notification failure');
        return setDoc(collection, id, data);
      };
      return operation(tx);
    });
  await expect(call(store, 'office', 'activity.submitReview', { activityId })).rejects.toThrow(
    'offline notification failure'
  );
  expect((await store.get('activities', activityId)).reviewStatus).toBe('draft');
  expect(await store.find('notifications', {})).toHaveLength(0);
  expect(await store.find('auditLogs', { type: 'activity_submit_review' })).toHaveLength(0);
});
