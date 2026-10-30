/**
 * T037 契约测试：退出待批占位、批准仅释放一次、调整/取消结束不再释放。
 * 关联：TASK-007/008、CL-003/006、SC-004。
 */

const claimActions = require('../../cloudfunctions/claim/logic').actions;
const taskActions = require('../../cloudfunctions/task/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seedExit(extra = {}) {
  const members = [
    {
      _id: 'staff1',
      name: '干事1',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    },
    {
      _id: 'staff2',
      name: '干事2',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    },
    {
      _id: 'director',
      name: '负责人',
      department: 'image',
      roles: [ROLES.IMAGE_DIRECTOR],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' },
    { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' },
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' }
  ];
  const activities = [
    { _id: 'act1', reviewStatus: 'accepted', majorChangeStatus: 'none', closeStatus: 'open' }
  ];
  const tasks = [
    {
      _id: 't1',
      activityId: 'act1',
      name: '摄影',
      category: 'photo',
      deliverables: ['photo'],
      mode: 'assigned',
      quota: 2,
      required: true,
      status: 'pending_arrange',
      publishStatus: 'published',
      deliverOwnerId: 'staff1',
      createdBy: 'director'
    }
  ];
  const taskParticipants = [
    {
      _id: 'p1',
      taskId: 't1',
      memberId: 'staff1',
      roleAtJoin: { department: 'image', roles: [ROLES.IMAGE_STAFF] },
      state: 'active',
      isDeliverOwner: true,
      joinedAt: new Date()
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
        taskParticipants,
        exitRequests: [],
        notifications: []
      },
      extra || {}
    )
  );
}

test('申请退出后待批占位，成员仍占名额', async () => {
  const store = seedExit();
  const r = await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '时间冲突'
  });
  expect(r.exitRequestId).toBeTruthy();
  const p = await store.get('taskParticipants', 'p1');
  expect(p.state).toBe('active'); // 待批仍占位
});

test('拒绝退出保留占位（CL-003）', async () => {
  const store = seedExit();
  const r = await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '冲突'
  });
  await runAction(claimActions, store, 'director-openid', 'claim.reviewExit', {
    exitRequestId: r.exitRequestId,
    decision: 'rejected',
    reason: '暂时无人接替'
  });
  const p = await store.get('taskParticipants', 'p1');
  expect(p.state).toBe('active');
  const req = await store.get('exitRequests', r.exitRequestId);
  expect(req.status).toBe('rejected');
});

test('批准退出仅释放一次名额', async () => {
  const store = seedExit();
  const r = await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '冲突'
  });
  await runAction(claimActions, store, 'director-openid', 'claim.reviewExit', {
    exitRequestId: r.exitRequestId,
    decision: 'approved'
  });

  const p = await store.get('taskParticipants', 'p1');
  expect(p.state).toBe('exited_approved');
  const t = await store.get('tasks', 't1');
  expect(t.deliverOwnerId).toBeNull(); // 退出者为交付责任人，清空待补员
  const active = await store.find('taskParticipants', { taskId: 't1', state: 'active' });
  expect(active.length).toBe(0);
});

test('已结束申请不可再审批（CLAIM_ENDED）', async () => {
  const store = seedExit();
  const r = await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '冲突'
  });
  await runAction(claimActions, store, 'director-openid', 'claim.reviewExit', {
    exitRequestId: r.exitRequestId,
    decision: 'approved'
  });
  await expect(
    runAction(claimActions, store, 'director-openid', 'claim.reviewExit', {
      exitRequestId: r.exitRequestId,
      decision: 'approved'
    })
  ).rejects.toMatchObject({ code: 'CLAIM_ENDED' });
});

test('同一成员同一任务至多一件待批申请（CLAIM_ALREADY_PENDING）', async () => {
  const store = seedExit();
  await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '冲突'
  });
  await expect(
    runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
      taskId: 't1',
      reason: '再次申请'
    })
  ).rejects.toMatchObject({ code: 'CLAIM_ALREADY_PENDING' });
});

test('非任务成员不可申请退出（TASK_BAD_STATE）', async () => {
  const store = seedExit();
  await expect(
    runAction(claimActions, store, 'staff2-openid', 'claim.requestExit', {
      taskId: 't1',
      reason: '我不在任务里'
    })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
});

test('人员调整结束的退出申请不再释放名额（CL-003）', async () => {
  const store = seedExit();
  const r = await runAction(claimActions, store, 'staff1-openid', 'claim.requestExit', {
    taskId: 't1',
    reason: '冲突'
  });
  // 负责人直接调整移出该成员 → 其待退出申请以人员调整结束
  await runAction(taskActions, store, 'director-openid', 'task.adjustParticipant', {
    taskId: 't1',
    removeMemberId: 'staff1',
    reason: '人员调整'
  });
  const req = await store.get('exitRequests', r.exitRequestId);
  expect(req.status).toBe('ended_by_adjust');
  // 再审批该申请 → 已结束，不能释放
  await expect(
    runAction(claimActions, store, 'director-openid', 'claim.reviewExit', {
      exitRequestId: r.exitRequestId,
      decision: 'approved'
    })
  ).rejects.toMatchObject({ code: 'CLAIM_ENDED' });
});
