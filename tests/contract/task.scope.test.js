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

test('首次完整发布向全部影像干事发送通知', async () => {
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
  const notifs = await store.find('notifications', { type: 'task_published' });
  expect(notifs.map((n) => n.recipientId).sort()).toEqual(['staff', 'staff2', 'staff3']);
  expect(notifs[0].summary.taskNames.length).toBe(1);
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
