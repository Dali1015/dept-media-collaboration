/**
 * T046 契约测试：自动关闭判定五类反例 + 正例。
 * 关联：CLOSE-001~005、CL-006、CL-011、SC-005。
 */

const closeActions = require('../../cloudfunctions/close/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function doneTask(id) {
  return {
    _id: id,
    activityId: 'act1',
    name: id,
    category: 'photo',
    deliverables: ['photo'],
    mode: 'assigned',
    quota: 1,
    required: true,
    status: 'done',
    publishStatus: 'published',
    deliverOwnerId: 'staff1'
  };
}

function seedClose(tasks) {
  const members = [
    {
      _id: 'director',
      name: '负责人',
      department: 'image',
      roles: [ROLES.IMAGE_DIRECTOR],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' }
  ];
  const activities = [
    {
      _id: 'act1',
      type: 'original',
      reviewStatus: 'accepted',
      majorChangeStatus: 'none',
      closeStatus: 'open'
    }
  ];
  return new FakeStore({
    members,
    wechatBindings,
    activities,
    tasks: tasks || [doneTask('t1')],
    taskParticipants: [],
    submissions: [],
    teacherReviews: [],
    notifications: [],
    auditLogs: []
  });
}

test('正例：首次完整发布成功且必要任务全完成，自动关闭', async () => {
  const store = seedClose();
  await store.update('activities', 'act1', { firstPublishedAt: new Date('2026-10-01') });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(true);
  const a = await store.get('activities', 'act1');
  expect(a.closeStatus).toBe('closed');
});

test('反例：首次完整发布未成功，不关闭（CLOSE-003）', async () => {
  const store = seedClose(); // 无 firstPublishedAt
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
  expect((await store.get('activities', 'act1')).closeStatus).toBe('open');
});

test('反例：有效必要集合为空（全部移出），不关闭（CLOSE-003）', async () => {
  const store = seedClose([]);
  await store.update('activities', 'act1', { firstPublishedAt: new Date('2026-10-01') });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
});

test('反例：仍有必要任务未完成，不关闭（CLOSE-003）', async () => {
  const store = seedClose([
    doneTask('t1'),
    Object.assign(doneTask('t2'), { status: 'director_review' })
  ]);
  await store.update('activities', 'act1', { firstPublishedAt: new Date('2026-10-01') });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
});

test('反例：活动已取消，不关闭（CL-006）', async () => {
  const store = seedClose();
  await store.update('activities', 'act1', {
    firstPublishedAt: new Date('2026-10-01'),
    closeStatus: 'cancelled'
  });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
});

test('反例：存在待复核重大变更，不关闭（CL-011）', async () => {
  const store = seedClose();
  await store.update('activities', 'act1', {
    firstPublishedAt: new Date('2026-10-01'),
    majorChangeStatus: 'major_change_pending'
  });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
});

test('反例：requiredTaskIds 中存在读取不到的任务时绝不误关闭活动', async () => {
  const store = seedClose([doneTask('t1')]);
  await store.update('activities', 'act1', {
    firstPublishedAt: new Date('2026-10-01'),
    requiredTaskIds: ['t1', 'missing-task']
  });
  const res = await runAction(closeActions, store, 'director-openid', 'close.judgeAutoClose', {
    activityId: 'act1'
  });
  expect(res.closed).toBe(false);
  expect((await store.get('activities', 'act1')).closeStatus).toBe('open');
});
