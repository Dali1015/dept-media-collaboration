/**
 * T052 契约测试：通知去重、审计只追加与越权裁剪（CL-008/015、LOG-001~003、NOTIFY-001、NFR-005/007、VIEW-001）。
 */

const notifyActions = require('../../cloudfunctions/notify/logic').actions;
const auditActions = require('../../cloudfunctions/audit/logic').actions;
const taskActions = require('../../cloudfunctions/task/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');
const { writeNotify } = require('../../cloudfunctions/_shared/notify');

function seed(over = {}) {
  const members = [
    {
      _id: 'admin',
      name: '系统管理员',
      department: 'office',
      roles: [ROLES.ADMIN],
      status: 'active'
    },
    {
      _id: 'dept',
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
      _id: 'staff1',
      name: '干事甲',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    },
    {
      _id: 'staff2',
      name: '干事乙',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
    { _id: 'b-dept', memberId: 'dept', openid: 'dept-openid', status: 'active' },
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' },
    { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' }
  ];
  return new FakeStore(
    Object.assign(
      {},
      {
        members,
        configs: [{ _id: 'firstAdminInitialized', value: { memberId: 'admin' } }],
        wechatBindings,
        notifications: [],
        auditLogs: [],
        tasks: [],
        taskParticipants: []
      },
      over || {}
    )
  );
}

test('notify.list 仅返回本人通知，按产生时间倒序', async () => {
  const store = seed({
    notifications: [
      {
        _id: 'n1',
        eventId: 'e1',
        recipientId: 'staff1',
        type: 'task_assigned',
        summary: { taskId: 't1' },
        createdAt: new Date('2026-10-01')
      },
      {
        _id: 'n2',
        eventId: 'e2',
        recipientId: 'staff2',
        type: 'task_assigned',
        summary: { taskId: 't2' },
        createdAt: new Date('2026-10-02')
      },
      {
        _id: 'n3',
        eventId: 'e3',
        recipientId: 'staff1',
        type: 'activity_cancelled',
        summary: {},
        createdAt: new Date('2026-10-03')
      }
    ]
  });
  const res = await runAction(notifyActions, store, 'staff1-openid', 'notify.list', {});
  expect(res.items.length).toBe(2);
  expect(res.unreadCount).toBe(2);
  expect(res.items.map((n) => n.recipientId)).toEqual(['staff1', 'staff1']);
  expect(res.items.map((n) => n._id)).toEqual(['n3', 'n1']); // 倒序
});

test('notify.markRead 与 notify.markAllRead 更新本人未读并拒绝越权', async () => {
  const store = seed({
    notifications: [
      {
        _id: 'n1',
        eventId: 'e1',
        recipientId: 'staff1',
        type: 'task_assigned',
        summary: { taskId: 't1' },
        read: false,
        createdAt: new Date('2026-10-01')
      },
      {
        _id: 'n2',
        eventId: 'e2',
        recipientId: 'staff1',
        type: 'task_published',
        summary: { taskIds: ['t2'] },
        read: false,
        createdAt: new Date('2026-10-02')
      },
      {
        _id: 'n3',
        eventId: 'e3',
        recipientId: 'staff2',
        type: 'task_assigned',
        summary: { taskId: 't3' },
        read: false,
        createdAt: new Date('2026-10-03')
      }
    ]
  });

  await expect(
    runAction(notifyActions, store, 'staff1-openid', 'notify.markRead', { notificationId: 'n3' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

  await runAction(notifyActions, store, 'staff1-openid', 'notify.markRead', {
    notificationId: 'n1'
  });
  let list = await runAction(notifyActions, store, 'staff1-openid', 'notify.list', {});
  expect(list.unreadCount).toBe(1);

  const allRes = await runAction(notifyActions, store, 'staff1-openid', 'notify.markAllRead', {});
  expect(allRes.updated).toBe(1);
  list = await runAction(notifyActions, store, 'staff1-openid', 'notify.list', {});
  expect(list.unreadCount).toBe(0);
  expect((await store.get('notifications', 'n3')).read).toBe(false);
});

test('通知按事件+接收人去重：writeNotify 不重复生成（CL-008）', async () => {
  const store = seed();
  await writeNotify(store, {
    eventId: 'e1',
    recipients: ['staff1'],
    type: 'task_claimed',
    summary: {}
  });
  await writeNotify(store, {
    eventId: 'e1',
    recipients: ['staff1'],
    type: 'task_claimed',
    summary: {}
  });
  const list = await store.find('notifications', { eventId: 'e1', recipientId: 'staff1' });
  expect(list.length).toBe(1);
});

test('审计按条件查询，只追加不改写（LOG-002）', async () => {
  const store = seed({
    auditLogs: [
      {
        _id: 'l1',
        actorId: 'director',
        roleAtOp: ['image_director'],
        type: 'activity_create',
        objectType: 'activity',
        objectId: 'a1',
        result: 'success',
        occurredAt: new Date('2026-10-01')
      },
      {
        _id: 'l2',
        actorId: 'dept',
        roleAtOp: ['admin_department'],
        type: 'activity_update',
        objectType: 'activity',
        objectId: 'a1',
        result: 'success',
        occurredAt: new Date('2026-10-02')
      }
    ]
  });
  const res = await runAction(auditActions, store, 'director-openid', 'audit.query', {
    type: 'activity_update'
  });
  expect(res.items.length).toBe(1);
  expect(res.items[0]._id).toBe('l2');
  // 无任何删除/更新接口，仅查询返回快照。
  expect((await store.find('auditLogs', {})).length).toBe(2);
});

test('审计越权：干事无权查询审计（AUTH_DENIED）', async () => {
  const store = seed();
  await expect(
    runAction(auditActions, store, 'staff1-openid', 'audit.query', {})
  ).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
});

test('审计裁剪：纯管理员只见安全类审计，不见业务审计（CL-010、US08-AC05）', async () => {
  const store = seed({
    auditLogs: [
      {
        _id: 'l1',
        actorId: 'admin',
        roleAtOp: ['admin'],
        type: 'member_create',
        objectType: 'member',
        objectId: 'm1',
        result: 'success',
        occurredAt: new Date('2026-10-01')
      },
      {
        _id: 'l2',
        actorId: 'director',
        roleAtOp: ['image_director'],
        type: 'activity_create',
        objectType: 'activity',
        objectId: 'a1',
        result: 'success',
        occurredAt: new Date('2026-10-02')
      }
    ]
  });
  const res = await runAction(auditActions, store, 'admin-openid', 'audit.query', {});
  expect(res.items.map((l) => l.type)).toEqual(['member_create']);
});

test('审计裁剪：行政/负责人只见业务审计，不见安全配置审计', async () => {
  const store = seed({
    auditLogs: [
      {
        _id: 'l1',
        actorId: 'admin',
        roleAtOp: ['admin'],
        type: 'config_update',
        objectType: 'config',
        objectId: 'c1',
        result: 'success',
        occurredAt: new Date('2026-10-01')
      },
      {
        _id: 'l2',
        actorId: 'director',
        roleAtOp: ['image_director'],
        type: 'activity_create',
        objectType: 'activity',
        objectId: 'a1',
        result: 'success',
        occurredAt: new Date('2026-10-02')
      }
    ]
  });
  const res = await runAction(auditActions, store, 'dept-openid', 'audit.query', {});
  expect(res.items.map((l) => l.type)).toEqual(['activity_create']);
});

test('干事任务列表仅见开放与本人相关任务（CL-010、VIEW-001）', async () => {
  const store = seed({
    tasks: [
      {
        _id: 't1',
        activityId: 'a1',
        name: '成片',
        category: 'editing',
        deliverables: ['edited_video'],
        mode: 'assigned',
        required: true,
        quota: 1,
        publishStatus: 'published',
        status: 'executing',
        deliverOwnerId: 'staff1'
      },
      {
        _id: 't2',
        activityId: 'a1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        required: true,
        quota: 2,
        publishStatus: 'published',
        status: 'pending_exec',
        deliverOwnerId: null
      },
      {
        _id: 't3',
        activityId: 'a1',
        name: '摄像',
        category: 'video',
        deliverables: ['raw_video'],
        mode: 'assigned',
        required: true,
        quota: 1,
        publishStatus: 'published',
        status: 'pending_exec',
        deliverOwnerId: 'staff2'
      }
    ],
    taskParticipants: [
      { _id: 'p1', taskId: 't1', memberId: 'staff1', state: 'active', isDeliverOwner: true }
    ]
  });
  const res = await runAction(taskActions, store, 'staff1-openid', 'task.list', {});
  const names = res.tasks.map((t) => t.name).sort();
  // 本人任务 t1（成片）+ 开放认领 t2（摄影）；非开放的他人任务 t3（摄像）不可见。
  expect(names).toEqual(['成片', '摄影']);
});
