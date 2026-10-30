/**
 * T024 契约测试：活动审核状态机 + 重大变更复核（ACT-004/005、CL-011）。
 * 覆盖：三类审核决定留痕、补充后重审、拒绝后修改重提保留旧决定、
 *       未承接不可变更、重大变更待复核不覆盖原要求、通过整体生效/拒绝保留。
 */

const activityActions = require('../../cloudfunctions/activity/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(extra = {}) {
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
      _id: 'sysadmin',
      name: '系统管理员',
      department: 'office',
      roles: [ROLES.ADMIN],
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
    { _id: 'b-sysadmin', memberId: 'sysadmin', openid: 'sysadmin-openid', status: 'active' },
    { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
  ];
  return new FakeStore(
    Object.assign(
      {},
      { members, wechatBindings, activities: [], activityDecisions: [] },
      extra || {}
    )
  );
}

function validArgs(over = {}) {
  return Object.assign(
    {
      name: '校庆拍摄',
      form: '现场拍摄',
      time: '2026-11-01',
      place: '操场',
      host: '行政部',
      mediaRequirement: '照片+视频'
    },
    over
  );
}

async function createActivity(store, over) {
  return runAction(
    activityActions,
    store,
    'admin-openid',
    'activity.createActivity',
    validArgs(over)
  );
}

async function createAndAccept(store) {
  const { activityId } = await createActivity(store);
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'accept'
  });
  return activityId;
}

test('行政创建活动为 draft（open），且仅行政可创建', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  const a = await store.get('activities', activityId);
  expect(a.reviewStatus).toBe('draft');
  expect(a.closeStatus).toBe('open');
  expect(a.type).toBe('original');

  await expect(
    runAction(activityActions, store, 'staff-openid', 'activity.createActivity', validArgs())
  ).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
  // 系统管理员单一角色不自动获得业务数据权限（CL-010）
  await expect(
    runAction(activityActions, store, 'sysadmin-openid', 'activity.createActivity', validArgs())
  ).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
});

test('三类审核决定：补充/拒绝须原因，留痕 kind=review', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });

  await expect(
    runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
      activityId,
      decision: 'need_more'
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });

  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'need_more',
    reason: '补充拍摄重点'
  });
  let a = await store.get('activities', activityId);
  expect(a.reviewStatus).toBe('need_more');

  const decs = await store.find('activityDecisions', { activityId });
  expect(decs.length).toBe(1);
  expect(decs[0].kind).toBe('review');
  expect(decs[0].decision).toBe('need_more');
  expect(decs[0].reason).toBe('补充拍摄重点');
});

test('补充信息后重审：need_more 可编辑后重新提交并承接', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'need_more',
    reason: '补充拍摄重点'
  });

  await runAction(activityActions, store, 'admin-openid', 'activity.updateActivity', {
    activityId,
    fields: { shootingFocus: '舞台特写' }
  });
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'accept'
  });

  const a = await store.get('activities', activityId);
  expect(a.reviewStatus).toBe('accepted');
  expect(a.shootingFocus).toBe('舞台特写');
});

test('不予承接后修改重提，保留旧决定记录', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'reject',
    reason: '档期冲突'
  });
  await runAction(activityActions, store, 'admin-openid', 'activity.updateActivity', {
    activityId,
    fields: { time: '2026-11-08' }
  });
  await runAction(activityActions, store, 'admin-openid', 'activity.submitReview', { activityId });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewDecision', {
    activityId,
    decision: 'accept'
  });

  const decs = await store.find('activityDecisions', { activityId });
  expect(decs.map((d) => d.decision)).toEqual(['reject', 'accept']);
  const a = await store.get('activities', activityId);
  expect(a.time).toBe('2026-11-08');
  expect(a.reviewStatus).toBe('accepted');
});

test('重大变更：未承接不可提交；待复核期间不覆盖原要求且不可重复提交', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.submitMajorChange', {
      activityId,
      before: { time: '2026-11-01' },
      after: { time: '2026-11-15' },
      reason: '场地调整'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_ACCEPTED' });

  const acceptedId = await createAndAccept(store);
  await runAction(activityActions, store, 'admin-openid', 'activity.submitMajorChange', {
    activityId: acceptedId,
    before: { time: '2026-11-01' },
    after: { time: '2026-11-15' },
    reason: '场地调整'
  });
  const a = await store.get('activities', acceptedId);
  expect(a.majorChangeStatus).toBe('major_change_pending');
  expect(a.time).toBe('2026-11-01'); // 原生效要求未被静默替换

  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.submitMajorChange', {
      activityId: acceptedId,
      before: { time: '2026-11-01' },
      after: { time: '2026-11-20' },
      reason: '再来一次'
    })
  ).rejects.toMatchObject({ code: 'ACT_BAD_STATE' });
});

test('重大变更复核：通过整体生效，拒绝保留原要求', async () => {
  const store = seed();
  const activityId = await createAndAccept(store);

  await runAction(activityActions, store, 'admin-openid', 'activity.submitMajorChange', {
    activityId,
    before: { time: '2026-11-01' },
    after: { time: '2026-12-01' },
    reason: '延期'
  });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewMajorChange', {
    activityId,
    decision: 'approved'
  });
  let a = await store.get('activities', activityId);
  expect(a.majorChangeStatus).toBe('approved');
  expect(a.time).toBe('2026-12-01');
  expect(
    (await store.findOne('activityDecisions', { activityId, kind: 'major_change' })).decision
  ).toBe('approved');

  await runAction(activityActions, store, 'admin-openid', 'activity.submitMajorChange', {
    activityId,
    before: { place: '操场' },
    after: { place: '报告厅' },
    reason: '地点变更'
  });
  await runAction(activityActions, store, 'director-openid', 'activity.reviewMajorChange', {
    activityId,
    decision: 'rejected',
    reason: '场地不可用'
  });
  a = await store.get('activities', activityId);
  expect(a.majorChangeStatus).toBe('rejected');
  expect(a.place).toBe('操场');
});

test('已承接后：重大字段须走复核，非重大字段可直接编辑留痕', async () => {
  const store = seed();
  const activityId = await createAndAccept(store);
  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.updateActivity', {
      activityId,
      fields: { time: '2026-12-25' }
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });

  await runAction(activityActions, store, 'admin-openid', 'activity.updateActivity', {
    activityId,
    fields: { attachmentNote: '附件另发' }
  });
  const a = await store.get('activities', activityId);
  expect(a.attachmentNote).toBe('附件另发');
});

test('已关闭/取消的活动不可编辑', async () => {
  const store = seed({
    activities: [
      {
        _id: 'closed-1',
        name: 'x',
        form: 'y',
        time: 't',
        place: 'p',
        host: 'h',
        mediaRequirement: 'm',
        reviewStatus: 'accepted',
        majorChangeStatus: 'none',
        closeStatus: 'closed',
        type: 'original'
      }
    ]
  });
  await expect(
    runAction(activityActions, store, 'admin-openid', 'activity.updateActivity', {
      activityId: 'closed-1',
      fields: { name: '新名' }
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
});

test('活动列表：行政可全量列举，干事无权', async () => {
  const store = seed();
  const { activityId } = await createActivity(store);
  const res = await runAction(activityActions, store, 'admin-openid', 'activity.list', {});
  expect(res.activities.length).toBe(1);
  expect(res.activities[0]._id).toBe(activityId);
  expect(res.activities[0].name).toBe('校庆拍摄');

  await expect(
    runAction(activityActions, store, 'staff-openid', 'activity.list', {})
  ).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
});
