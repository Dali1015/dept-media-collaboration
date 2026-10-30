/**
 * T060 契约测试：基础工作统计（STAT-001、CL-009、SC-011、VIEW-001、NFR-007）。
 * 使用 SC-011 固定验收数据核对四类结果，并验证月份过滤、补充不重复活动、
 * 取消/移出/退出不丢历史参与、零分母、以及干事/管理员权限裁剪。
 */

const statActions = require('../../cloudfunctions/stat/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function m(y, month, day) {
  return new Date(y, month - 1, day, 0, 0, 0);
}

function seed() {
  const members = [
    { _id: 'M1', name: '甲', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' },
    { _id: 'M2', name: '乙', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' },
    { _id: 'M3', name: '丙', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' },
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
    { _id: 'sa', name: '纯管理员', department: 'office', roles: [ROLES.ADMIN], status: 'active' }
  ];
  const wechatBindings = [
    { _id: 'b-M1', memberId: 'M1', openid: 'M1-openid', status: 'active' },
    { _id: 'b-M2', memberId: 'M2', openid: 'M2-openid', status: 'active' },
    { _id: 'b-M3', memberId: 'M3', openid: 'M3-openid', status: 'active' },
    { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-sa', memberId: 'sa', openid: 'sa-openid', status: 'active' }
  ];
  const activities = [
    {
      _id: 'A1',
      type: 'original',
      name: '活动一',
      reviewStatus: 'accepted',
      closeStatus: 'closed',
      createdAt: m(2026, 10, 5)
    },
    {
      _id: 'A2',
      type: 'original',
      name: '活动二',
      reviewStatus: 'accepted',
      closeStatus: 'cancelled',
      createdAt: m(2026, 10, 6)
    },
    {
      _id: 'A3',
      type: 'original',
      name: '活动三',
      reviewStatus: 'accepted',
      closeStatus: 'open',
      createdAt: m(2026, 10, 7)
    },
    {
      _id: 'S1act',
      type: 'supplement',
      originActivityId: 'A1',
      name: '补充一',
      reviewStatus: 'accepted',
      closeStatus: 'open',
      createdAt: m(2026, 10, 8)
    },
    {
      _id: 'A-old',
      type: 'original',
      name: '上月活动',
      reviewStatus: 'accepted',
      closeStatus: 'open',
      createdAt: m(2026, 9, 15)
    }
  ];
  const tasks = [
    {
      _id: 'T1',
      activityId: 'A1',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 10),
      status: 'done'
    },
    {
      _id: 'T2',
      activityId: 'A1',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 11),
      status: 'done'
    },
    {
      _id: 'T3',
      activityId: 'A2',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 12),
      status: 'done'
    },
    {
      _id: 'T4',
      activityId: 'A2',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 13),
      status: 'executing'
    },
    {
      _id: 'T5',
      activityId: 'A3',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 14),
      status: 'pending_exec'
    },
    {
      _id: 'S1',
      activityId: 'S1act',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 15),
      status: 'pending_exec'
    },
    {
      _id: 'T6',
      activityId: 'A3',
      required: true,
      publishStatus: 'removed_from_scope',
      firstPublishedAt: m(2026, 10, 16),
      status: 'executing'
    },
    {
      _id: 'draft1',
      activityId: 'A3',
      required: true,
      publishStatus: 'draft',
      firstPublishedAt: null,
      status: 'pending_arrange'
    },
    {
      _id: 'container1',
      activityId: 'A3',
      required: false,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 10, 17),
      status: 'executing'
    },
    {
      _id: 'T-old',
      activityId: 'A3',
      required: true,
      publishStatus: 'published',
      firstPublishedAt: m(2026, 9, 20),
      status: 'done'
    }
  ];
  const taskParticipants = [
    { _id: 'p1', taskId: 'T1', memberId: 'M1', state: 'active' },
    { _id: 'p2', taskId: 'T2', memberId: 'M1', state: 'active' },
    { _id: 'p3', taskId: 'T2', memberId: 'M2', state: 'exited_approved' }, // 退出后再加入，组合仍只计一次
    { _id: 'p4', taskId: 'T2', memberId: 'M2', state: 'active' },
    { _id: 'p5', taskId: 'T3', memberId: 'M2', state: 'active' },
    { _id: 'p6', taskId: 'T4', memberId: 'M3', state: 'ended_by_cancel' },
    { _id: 'p7', taskId: 'T5', memberId: 'M3', state: 'active' },
    { _id: 'p8', taskId: 'S1', memberId: 'M1', state: 'active' },
    { _id: 'p9', taskId: 'T6', memberId: 'M2', state: 'active' },
    { _id: 'p10', taskId: 'container1', memberId: 'M3', state: 'active' } // 容器不计入参与（行政视角 8 对而非 9）
  ];
  return new FakeStore({ members, wechatBindings, activities, tasks, taskParticipants });
}

test('SC-011：活动/任务/完成率/参与四类结果逐项一致', async () => {
  const store = seed();
  const res = await runAction(statActions, store, 'admin-openid', 'stat.query', {
    month: '2026-10'
  });

  expect(res.activities).toEqual({ total: 3, open: 1, closed: 1, cancelled: 1 });
  expect(res.tasks).toEqual({ total: 7, supplement: 1, cancelled: 1, removed: 1 });
  expect(res.completionRate).toEqual({ denominator: 5, completed: 3, rate: 60 });
  expect(res.participation).toEqual({ pairs: 8, members: 3 });
});

test('影像负责人获准范围同样可见完整汇总（CL-009）', async () => {
  const store = seed();
  const res = await runAction(statActions, store, 'director-openid', 'stat.query', {
    month: '2026-10'
  });
  expect(res.activities.total).toBe(3);
  expect(res.tasks.total).toBe(7);
  expect(res.completionRate.rate).toBe(60);
  expect(res.participation.pairs).toBe(8);
});

test('干事仅见本人参与，无法获得业务汇总（US10-AC03、NFR-007）', async () => {
  const store = seed();
  const res = await runAction(statActions, store, 'M1-openid', 'stat.query', { month: '2026-10' });

  expect(res.activities).toBeNull();
  expect(res.tasks).toBeNull();
  expect(res.completionRate).toBeNull();
  // M1 参与 T1、T2、S1（容器不计）。
  expect(res.participation).toEqual({ pairs: 3, members: 1 });
});

test('纯管理员无默认业务统计权（AUTH_DENIED）', async () => {
  const store = seed();
  await expect(
    runAction(statActions, store, 'sa-openid', 'stat.query', { month: '2026-10' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('零分母显示无可统计任务，不报 100%（EC-015）', async () => {
  const store = new FakeStore({
    members: [
      {
        _id: 'admin',
        name: '行政',
        department: 'office',
        roles: [ROLES.ADMIN_DEPARTMENT],
        status: 'active'
      }
    ],
    wechatBindings: [
      { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' }
    ],
    activities: [
      {
        _id: 'A2',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'cancelled',
        createdAt: m(2026, 10, 1)
      }
    ],
    tasks: [
      {
        _id: 'T4',
        activityId: 'A2',
        required: true,
        publishStatus: 'published',
        firstPublishedAt: m(2026, 10, 2),
        status: 'executing'
      }
    ],
    taskParticipants: [{ _id: 'p1', taskId: 'T4', memberId: 'M3', state: 'ended_by_cancel' }]
  });
  const res = await runAction(statActions, store, 'admin-openid', 'stat.query', {
    month: '2026-10'
  });

  expect(res.tasks).toEqual({ total: 1, supplement: 0, cancelled: 1, removed: 0 });
  expect(res.completionRate).toEqual({ denominator: 0, completed: 0, rate: null });
});
