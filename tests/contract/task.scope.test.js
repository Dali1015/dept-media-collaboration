/**
 * T030 契约测试：首次完整发布门槛 + 范围变更整体生效。
 * 关联：CL-001/002、CLOSE-004、NFR-004；并顺带覆盖直接分派与人员调整（T034）。
 */

const taskActions = require('../../cloudfunctions/task/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(extra = {}) {
  const members = [
    {
      _id: 'director',
      name: '负责人',
      department: 'image',
      roles: [ROLES.IMAGE_DIRECTOR],
      status: 'active'
    },
    {
      _id: 'director2',
      name: '负责人2',
      department: 'image',
      roles: [ROLES.IMAGE_DIRECTOR],
      status: 'active'
    },
    {
      _id: 'admin',
      name: '行政',
      department: 'office',
      roles: [ROLES.ADMIN_DEPARTMENT],
      status: 'active'
    },
    {
      _id: 'staff',
      name: '干事',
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
      _id: 'staff3',
      name: '干事3',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-director2', memberId: 'director2', openid: 'director2-openid', status: 'active' },
    { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
    { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' },
    { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' },
    { _id: 'b-staff3', memberId: 'staff3', openid: 'staff3-openid', status: 'active' }
  ];
  const activities = [
    {
      _id: 'act1',
      type: 'original',
      name: '已承接活动',
      reviewStatus: 'accepted',
      majorChangeStatus: 'none',
      closeStatus: 'open',
      createdBy: 'admin'
    }
  ];
  return new FakeStore(
    Object.assign(
      {},
      {
        members,
        wechatBindings,
        activities,
        tasks: [],
        taskParticipants: [],
        exitRequests: [],
        notifications: []
      },
      extra || {}
    )
  );
}

function validCreateArgs(activityId = 'act1') {
  return {
    activityId,
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'assigned',
    quota: 2
  };
}

test('未承接活动不能创建任务（ACT_NOT_ACCEPTED）', async () => {
  const store = seed({
    activities: [
      { _id: 'act-draft', reviewStatus: 'draft', majorChangeStatus: 'none', closeStatus: 'open' }
    ]
  });
  await expect(
    runAction(
      taskActions,
      store,
      'director-openid',
      'task.createTask',
      validCreateArgs('act-draft')
    )
  ).rejects.toMatchObject({ code: 'ACT_NOT_ACCEPTED' });
});

test('行政与干事不能创建任务（AUTH_DENIED）', async () => {
  const store = seed();
  await expect(
    runAction(taskActions, store, 'admin-openid', 'task.createTask', validCreateArgs())
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    runAction(taskActions, store, 'staff-openid', 'task.createTask', validCreateArgs())
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('首次完整发布一次性发布整个集合并记录 firstPublishedAt', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  const t2 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄像',
    category: 'video',
    deliverables: ['raw_video'],
    mode: 'assigned',
    quota: 1
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId, t2.taskId]
  });

  const a = await store.get('activities', 'act1');
  expect(a.firstPublishedAt).toBeTruthy();
  const tasks = await store.find('tasks', {});
  expect(tasks.length).toBe(2);
  tasks.forEach((t) => expect(t.publishStatus).toBe('published'));
});

test('完整性门槛：混入非本活动任务时整体失败，不部分发布', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        majorChangeStatus: 'none',
        closeStatus: 'open'
      },
      {
        _id: 'act2',
        type: 'original',
        reviewStatus: 'accepted',
        majorChangeStatus: 'none',
        closeStatus: 'open'
      }
    ]
  });
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs('act1')
  );
  const t2 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs('act2')
  );

  await expect(
    runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [t1.taskId, t2.taskId]
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });

  const t1doc = await store.get('tasks', t1.taskId);
  expect(t1doc.publishStatus).toBe('draft');
  const a = await store.get('activities', 'act1');
  expect(a.firstPublishedAt).toBeUndefined();
});

test('空集合不可首次发布；首次发布不可重复', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await expect(
    runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: []
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });

  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  await expect(
    runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [t1.taskId]
    })
  ).rejects.toMatchObject({ code: 'ACT_BAD_STATE' });
});

test('范围变更：新增纳入、移出保留历史、集合整体生效', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  const t2 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄像',
    category: 'video',
    deliverables: ['raw_video'],
    mode: 'assigned',
    quota: 1
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId, t2.taskId]
  });

  const t3 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '剪辑',
    category: 'editing',
    deliverables: ['edited_video'],
    mode: 'assigned',
    quota: 1
  });
  await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
    activityId: 'act1',
    added: [t3.taskId],
    removed: [t1.taskId],
    reason: '补充剪辑范围'
  });

  const t1doc = await store.get('tasks', t1.taskId);
  expect(t1doc.publishStatus).toBe('removed_from_scope'); // 历史不删，文档仍在
  const t3doc = await store.get('tasks', t3.taskId);
  expect(t3doc.publishStatus).toBe('published');
  const tasks = await store.find('tasks', {});
  expect(tasks.length).toBe(3); // 历史保留
});

test('范围变更整体生效：任一移出项非法时原范围不变', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  const t3 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '剪辑',
    category: 'editing',
    deliverables: ['edited_video'],
    mode: 'assigned',
    quota: 1
  }); // 仍是 draft

  await expect(
    runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      removed: [t1.taskId, t3.taskId], // t3 未发布，非法移除
      reason: '范围调整'
    })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });

  const t1doc = await store.get('tasks', t1.taskId);
  expect(t1doc.publishStatus).toBe('published'); // 原范围不变（整体回滚）
});

test('已关闭活动不可范围变更（ACT_NOT_EDITABLE）', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        majorChangeStatus: 'none',
        closeStatus: 'closed'
      }
    ]
  });
  await expect(
    runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      removed: ['x'],
      reason: '调整'
    })
  ).rejects.toMatchObject({ code: 'ACT_NOT_EDITABLE' });
});

test('CR-004 AC14：本批全为直接分派时首次发布不写全员通知，发布本身成功', async () => {
  // 按 007/CR-004 AC14 反转原“首次完整发布向全部影像干事发送通知”用例：该批只有直接分派任务。
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  expect((await store.get('tasks', t1.taskId)).publishStatus).toBe('published');
  expect((await store.get('activities', 'act1')).firstPublishedAt).toBeTruthy();
  const notifs = await store.find('notifications', { type: 'task_published' });
  expect(notifs).toEqual([]);
});

test('直接分派立即生效并生成通知与交付责任人', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });

  await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
    taskId: t1.taskId,
    memberId: 'staff',
    asDeliverOwner: true
  });

  const parts = await store.find('taskParticipants', { taskId: t1.taskId });
  expect(parts.length).toBe(1);
  expect(parts[0].state).toBe('active');
  expect(parts[0].isDeliverOwner).toBe(true);
  const task = await store.get('tasks', t1.taskId);
  expect(task.deliverOwnerId).toBe('staff');
  const notifs = await store.find('notifications', { recipientId: 'staff' });
  const assignedNotifs = notifs.filter((n) => n.type === 'task_assigned');
  expect(assignedNotifs.length).toBe(1);
});

test('重复分派与名额已满被拒绝（TASK_BAD_STATE）', async () => {
  const store = seed();
  const t1 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'assigned',
    quota: 1
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });

  await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
    taskId: t1.taskId,
    memberId: 'staff'
  });
  await expect(
    runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
      taskId: t1.taskId,
      memberId: 'staff'
    })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
  await expect(
    runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
      taskId: t1.taskId,
      memberId: 'staff2'
    })
  ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
});

test('非干事成员不可被直接分派（GEN_INVALID）', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });

  await expect(
    runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
      taskId: t1.taskId,
      memberId: 'admin'
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });
});

test('人员调整：移出交付责任人须重指派，否则待补员', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
    taskId: t1.taskId,
    memberId: 'staff',
    asDeliverOwner: true
  });
  await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
    taskId: t1.taskId,
    memberId: 'staff2'
  });

  // 移出交付责任人 staff，指派 staff2 接续
  await runAction(taskActions, store, 'director-openid', 'task.adjustParticipant', {
    taskId: t1.taskId,
    removeMemberId: 'staff',
    newDeliverOwnerId: 'staff2',
    reason: '调整责任人'
  });
  const task = await store.get('tasks', t1.taskId);
  expect(task.deliverOwnerId).toBe('staff2');
  const removed = await store.find('taskParticipants', { taskId: t1.taskId, memberId: 'staff' });
  expect(removed[0].state).toBe('removed');
});

test('人员调整：移出交付责任人未重指派则待补员', async () => {
  const store = seed();
  const t1 = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    validCreateArgs()
  );
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
    taskId: t1.taskId,
    memberId: 'staff',
    asDeliverOwner: true
  });

  await runAction(taskActions, store, 'director-openid', 'task.adjustParticipant', {
    taskId: t1.taskId,
    removeMemberId: 'staff',
    reason: '移出待补员'
  });
  const task = await store.get('tasks', t1.taskId);
  expect(task.deliverOwnerId).toBeNull();
});

test('任务列表按角色裁剪字段', async () => {
  const store = seed();
  const t1 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'open_claim',
    quota: 2
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });

  const byDirector = await runAction(taskActions, store, 'director-openid', 'task.list', {});
  expect(byDirector.tasks.length).toBe(1);
  expect(byDirector.tasks[0].name).toBe('摄影');
  expect(byDirector.tasks[0].deliverOwnerId).toBeDefined(); // 负责人全字段

  const byStaff = await runAction(taskActions, store, 'staff-openid', 'task.list', {});
  expect(byStaff.tasks.length).toBe(1);
  expect(byStaff.tasks[0].name).toBe('摄影');
  // R06：干事需要对象标识与责任标记才能完成认领/退出/交付；其余字段仍受白名单限制。
  expect(byStaff.tasks[0]._id).toBe(t1.taskId);
  expect(byStaff.tasks[0].deliverOwnerId).toBeDefined();
  expect(byStaff.tasks[0].createdBy).toBeUndefined();
});

test('范围新增发布同样通知全部影像干事', async () => {
  const store = seed();
  const t1 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'open_claim',
    quota: 2
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: [t1.taskId]
  });
  const t3 = await runAction(taskActions, store, 'director-openid', 'task.createTask', {
    activityId: 'act1',
    name: '剪辑',
    category: 'editing',
    deliverables: ['edited_video'],
    mode: 'open_claim',
    quota: 1
  });

  await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
    activityId: 'act1',
    added: [t3.taskId],
    reason: '新增任务并直接发布'
  });

  const notifs = await store.find('notifications', { type: 'task_published' });
  const addedNotifs = notifs.filter((n) => (n.summary.taskNames || []).indexOf('剪辑') >= 0);
  expect(addedNotifs.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2', 'staff3']);
});

// ---------------------------------------------------------------------------
// CR-004 收紧（CR004-FR-009，AC12～AC14，CV01～CV04、CV10～CV11）
// ---------------------------------------------------------------------------

function taskArgs(name, mode, extra) {
  return Object.assign(
    { activityId: 'act1', name, category: 'photo', deliverables: ['photo'], mode, quota: 1 },
    extra || {}
  );
}

async function create(store, name, mode, extra) {
  const r = await runAction(
    taskActions,
    store,
    'director-openid',
    'task.createTask',
    taskArgs(name, mode, extra)
  );
  return r.taskId;
}

async function publishedNotifs(store) {
  return store.find('notifications', { type: 'task_published' });
}

describe('CR-004 首次整体发布通知只含开放认领任务', () => {
  test('CV01：开放认领任务首次发布，3 名有效干事各收一条，非干事不收', async () => {
    const store = seed();
    const id = await create(store, '开放摄影', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [id]
    });
    const notifs = await publishedNotifs(store);
    expect(notifs.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2', 'staff3']);
    for (const n of notifs) {
      expect(n.eventId).toBe('task_published:act1');
      expect(n.summary).toEqual({
        activityId: 'act1',
        activityName: '已承接活动',
        taskIds: [id],
        taskNames: ['开放摄影']
      });
    }
  });

  test('CV10 / AC12：2 个开放认领 + 1 个直接分派，摘要只含 2 个开放认领任务', async () => {
    const store = seed();
    const o1 = await create(store, '开放A', 'open_claim');
    const as = await create(store, '分派B', 'assigned');
    const o2 = await create(store, '开放C', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [o1, as, o2]
    });
    const notifs = await publishedNotifs(store);
    expect(notifs.length).toBe(3);
    for (const n of notifs) {
      expect(n.summary.taskIds).toEqual([o1, o2]);
      expect(n.summary.taskNames).toEqual(['开放A', '开放C']);
      expect(JSON.stringify(n.summary)).not.toContain('分派B');
    }
    // 三个任务都已发布，直接分派任务本身不受通知过滤影响。
    for (const id of [o1, as, o2]) {
      expect((await store.get('tasks', id)).publishStatus).toBe('published');
    }
  });

  test('CV02：重复首次发布被拒绝，不产生重复通知', async () => {
    const store = seed();
    const id = await create(store, '开放摄影', 'open_claim');
    const args = { activityId: 'act1', taskIds: [id] };
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', args);
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', args)
    ).rejects.toMatchObject({ code: 'ACT_BAD_STATE' });
    expect((await publishedNotifs(store)).length).toBe(3);
  });

  test('CV04：停用干事不收通知', async () => {
    const store = seed();
    await store.update('members', 'staff2', { status: 'disabled' });
    const id = await create(store, '开放摄影', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [id]
    });
    const ids = (await publishedNotifs(store)).map((n) => n.recipientId).sort();
    expect(ids).toEqual(['staff', 'staff3']);
  });

  test('CV04：发布因校验失败整体回滚，不留下任何通知', async () => {
    const store = seed({
      activities: [
        {
          _id: 'act1',
          type: 'original',
          name: '已承接活动',
          reviewStatus: 'accepted',
          majorChangeStatus: 'none',
          closeStatus: 'open',
          createdBy: 'admin'
        },
        {
          _id: 'act2',
          type: 'original',
          name: '其他活动',
          reviewStatus: 'accepted',
          majorChangeStatus: 'none',
          closeStatus: 'open',
          createdBy: 'admin'
        }
      ]
    });
    const id = await create(store, '开放摄影', 'open_claim');
    const foreign = await create(store, '别处任务', 'open_claim', { activityId: 'act2' });
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
        activityId: 'act1',
        taskIds: [id, foreign]
      })
    ).rejects.toMatchObject({ code: 'GEN_INVALID' });
    expect(await store.find('notifications', {})).toEqual([]);
    expect((await store.get('tasks', id)).publishStatus).toBe('draft');
  });
});

describe('CR-004 范围新增通知只含开放认领任务', () => {
  async function published(store) {
    const first = await create(store, '首发开放', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [first]
    });
    return first;
  }

  test('CV11 / AC13：范围新增仅直接分派，不产生全员通知', async () => {
    const store = seed();
    await published(store);
    const before = (await publishedNotifs(store)).length;
    const as = await create(store, '新增分派', 'assigned');
    await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      added: [as],
      reason: '新增分派任务'
    });
    expect((await store.get('tasks', as)).publishStatus).toBe('published');
    expect((await publishedNotifs(store)).length).toBe(before);
  });

  test('CV11 / AC13：范围新增混合模式，只列开放认领任务', async () => {
    const store = seed();
    await published(store);
    const as = await create(store, '新增分派', 'assigned');
    const op = await create(store, '新增开放', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      added: [as, op],
      reason: '新增两项'
    });
    const added = (await publishedNotifs(store)).filter((n) => n.eventId !== 'task_published:act1');
    expect(added.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2', 'staff3']);
    for (const n of added) {
      expect(n.summary.taskIds).toEqual([op]);
      expect(n.summary.taskNames).toEqual(['新增开放']);
    }
  });

  test('CV03：只删除任务不产生发布通知', async () => {
    const store = seed();
    const first = await published(store);
    const before = (await publishedNotifs(store)).length;
    await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      removed: [first],
      reason: '取消该任务'
    });
    expect((await store.get('tasks', first)).publishStatus).toBe('removed_from_scope');
    expect((await publishedNotifs(store)).length).toBe(before);
  });

  test('范围变更失败整体回滚，不留下新增通知', async () => {
    const store = seed();
    await published(store);
    const before = (await store.find('notifications', {})).length;
    const op = await create(store, '新增开放', 'open_claim');
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.changeScope', {
        activityId: 'act1',
        added: [op],
        removed: ['no-such-task'],
        reason: '含非法移出项'
      })
    ).rejects.toMatchObject({ code: 'GEN_INVALID' });
    expect((await store.find('notifications', {})).length).toBe(before);
    expect((await store.get('tasks', op)).publishStatus).toBe('draft');
  });

  test('同一新增范围重复提交：第二次因任务已非草稿被拒，通知不重复', async () => {
    const store = seed();
    await published(store);
    const op = await create(store, '新增开放', 'open_claim');
    const args = { activityId: 'act1', added: [op], reason: '新增' };
    await runAction(taskActions, store, 'director-openid', 'task.changeScope', args);
    const count = (await publishedNotifs(store)).length;
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.changeScope', args)
    ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
    expect((await publishedNotifs(store)).length).toBe(count);
  });

  test('停用干事不收范围新增通知', async () => {
    const store = seed();
    await published(store);
    await store.update('members', 'staff3', { status: 'disabled' });
    const op = await create(store, '新增开放', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
      activityId: 'act1',
      added: [op],
      reason: '新增'
    });
    const added = (await publishedNotifs(store)).filter((n) => n.eventId !== 'task_published:act1');
    expect(added.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2']);
  });
});

describe('草稿任务编辑/删除与列表参与者详情增强', () => {
  test('负责人可修改与删除草稿任务，删除同时清理活动 requiredTaskIds', async () => {
    const store = seed();
    const t1 = await create(store, '初版草稿', 'open_claim');
    await runAction(taskActions, store, 'director-openid', 'task.updateDraft', {
      taskId: t1,
      name: '新版草稿',
      category: 'video',
      deliverables: ['raw_video'],
      mode: 'assigned',
      quota: 3
    });
    const updated = await store.get('tasks', t1);
    expect(updated).toMatchObject({
      name: '新版草稿',
      category: 'video',
      deliverables: ['raw_video'],
      mode: 'assigned',
      quota: 3
    });

    await runAction(taskActions, store, 'director-openid', 'task.deleteDraft', { taskId: t1 });
    expect(await store.get('tasks', t1)).toBeNull();
    expect((await store.get('activities', 'act1')).requiredTaskIds).not.toContain(t1);
  });

  test('已发布任务禁止 updateDraft/deleteDraft；非负责人操作报 AUTH_DENIED', async () => {
    const store = seed();
    const t1 = await create(store, '草稿', 'open_claim');
    await expect(
      runAction(taskActions, store, 'staff-openid', 'task.updateDraft', {
        taskId: t1,
        name: '改名',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1
      })
    ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
    await expect(
      runAction(taskActions, store, 'admin-openid', 'task.deleteDraft', { taskId: t1 })
    ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [t1]
    });
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.updateDraft', {
        taskId: t1,
        name: '改名',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 1
      })
    ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
    await expect(
      runAction(taskActions, store, 'director-openid', 'task.deleteDraft', { taskId: t1 })
    ).rejects.toMatchObject({ code: 'TASK_BAD_STATE' });
  });

  test('task.list 返回活跃人数、责任人姓名与参与者姓名，纯干事不暴露 activeParticipants', async () => {
    const store = seed();
    const t1 = await create(store, '主舞台摄影', 'open_claim', { quota: 2 });
    await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
      activityId: 'act1',
      taskIds: [t1]
    });
    await runAction(taskActions, store, 'director-openid', 'task.assignParticipant', {
      taskId: t1,
      memberId: 'staff',
      asDeliverOwner: true
    });

    const byDirector = await runAction(taskActions, store, 'director-openid', 'task.list', {});
    expect(byDirector.tasks[0]).toMatchObject({
      activeCount: 1,
      deliverOwnerName: '干事',
      participantNames: ['干事']
    });
    expect(byDirector.tasks[0].activeParticipants).toEqual([{ memberId: 'staff', name: '干事' }]);

    const byStaff = await runAction(taskActions, store, 'staff-openid', 'task.list', {});
    expect(byStaff.tasks[0]).toMatchObject({
      activeCount: 1,
      deliverOwnerName: '干事',
      participantNames: ['干事']
    });
    expect(byStaff.tasks[0].activeParticipants).toBeUndefined();
  });
});
