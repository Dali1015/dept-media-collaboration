/**
 * T036 契约测试：并发认领不超额、不重复占位。
 * 关联：TASK-005/006、CL-017、NFR-003、SC-003。
 */

const claimActions = require('../../cloudfunctions/claim/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seedClaim(extra = {}) {
  const names = ['staff1', 'staff2', 'staff3', 'staff4'];
  const members = names.map((id) => ({
    _id: id,
    name: id,
    department: 'image',
    roles: [ROLES.IMAGE_STAFF],
    status: 'active'
  }));
  const wechatBindings = names.map((id) => ({
    _id: 'b-' + id,
    memberId: id,
    openid: id + '-openid',
    status: 'active'
  }));
  const activities = [
    { _id: 'act1', reviewStatus: 'accepted', majorChangeStatus: 'none', closeStatus: 'open' }
  ];
  const tasks = [
    {
      _id: 't1',
      activityId: 'act1',
      name: '开放摄影',
      category: 'photo',
      deliverables: ['photo'],
      mode: 'open_claim',
      quota: 2,
      required: true,
      status: 'pending_arrange',
      publishStatus: 'published',
      deliverOwnerId: null,
      createdBy: 'director'
    }
  ];
  return new FakeStore(
    Object.assign(
      {},
      {
        members,
        wechatBindings,
        activities,
        tasks,
        taskParticipants: [],
        exitRequests: [],
        notifications: []
      },
      extra || {}
    )
  );
}

test('并发认领不超额：2 名额 3 人抢，仅 2 人成功', async () => {
  const store = seedClaim();
  const results = await Promise.allSettled([
    runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' }),
    runAction(claimActions, store, 'staff2-openid', 'claim.claimTask', { taskId: 't1' }),
    runAction(claimActions, store, 'staff3-openid', 'claim.claimTask', { taskId: 't1' })
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  expect(fulfilled.length).toBe(2);
  const rejected = results.filter((r) => r.status === 'rejected');
  expect(rejected.length).toBe(1);
  expect(rejected[0].reason).toMatchObject({ code: 'CLAIM_NO_QUOTA' });

  const active = await store.find('taskParticipants', { taskId: 't1', state: 'active' });
  expect(active.length).toBe(2);
});

test('重复认领不重复占位（CLAIM_DUP）', async () => {
  const store = seedClaim();
  await runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' });
  await expect(
    runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'CLAIM_DUP' });
  const active = await store.find('taskParticipants', { taskId: 't1', state: 'active' });
  expect(active.length).toBe(1);
});

test('非开放认领任务不可认领（TASK_NOT_OPEN）', async () => {
  const store = seedClaim({
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '指派摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 2,
        required: true,
        status: 'pending_arrange',
        publishStatus: 'published',
        deliverOwnerId: null
      }
    ]
  });
  await expect(
    runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'TASK_NOT_OPEN' });
});

test('名额用尽后认领被拒绝（CLAIM_NO_QUOTA）', async () => {
  const store = seedClaim({
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '开放摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1,
        required: true,
        status: 'pending_arrange',
        publishStatus: 'published',
        deliverOwnerId: null
      }
    ]
  });
  await runAction(claimActions, store, 'staff1-openid', 'claim.claimTask', { taskId: 't1' });
  await expect(
    runAction(claimActions, store, 'staff2-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'CLAIM_NO_QUOTA' });
});

test('首个认领成功者成为交付责任人（CL-005）', async () => {
  const store = seedClaim();
  await runAction(claimActions, store, 'staff2-openid', 'claim.claimTask', { taskId: 't1' });
  const t = await store.get('tasks', 't1');
  expect(t.deliverOwnerId).toBe('staff2');
  const p = await store.findOne('taskParticipants', {
    taskId: 't1',
    memberId: 'staff2',
    state: 'active'
  });
  expect(p.isDeliverOwner).toBe(true);
});

test('非干事角色不可认领（AUTH_DENIED）', async () => {
  const store = seedClaim({
    members: [
      {
        _id: 'director',
        name: '负责人',
        department: 'image',
        roles: [ROLES.IMAGE_DIRECTOR],
        status: 'active'
      }
    ],
    wechatBindings: [
      { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' }
    ]
  });
  await expect(
    runAction(claimActions, store, 'director-openid', 'claim.claimTask', { taskId: 't1' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});
