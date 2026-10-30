/**
 * R15 回归测试：统计自然月按北京时间显式换算，不依赖运行主机时区；
 * 干事本人参与同样按同一发布月份限定。
 */

const statActions = require('../../cloudfunctions/stat/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

// 2026-10-31 16:30 UTC = 北京时间 2026-11-01 00:30 → 应归入 2026-11。
const BOUNDARY = new Date('2026-10-31T16:30:00Z');

function seed() {
  return new FakeStore({
    members: [
      {
        _id: 'admin',
        name: '行政',
        department: 'office',
        roles: [ROLES.ADMIN_DEPARTMENT],
        status: 'active'
      },
      { _id: 'M1', name: '甲', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    wechatBindings: [
      { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
      { _id: 'b-M1', memberId: 'M1', openid: 'M1-openid', status: 'active' }
    ],
    activities: [
      {
        _id: 'A1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        createdAt: BOUNDARY
      }
    ],
    tasks: [
      {
        _id: 'T1',
        activityId: 'A1',
        required: true,
        publishStatus: 'published',
        firstPublishedAt: BOUNDARY,
        status: 'executing'
      }
    ],
    taskParticipants: [{ _id: 'p1', taskId: 'T1', memberId: 'M1', state: 'active' }]
  });
}

test('R15：跨 UTC 月末的创建/发布时间归入北京时间次月', async () => {
  const store = seed();
  const nov = await runAction(statActions, store, 'admin-openid', 'stat.query', {
    month: '2026-11'
  });
  expect(nov.activities.total).toBe(1);
  expect(nov.tasks.total).toBe(1);
  expect(nov.completionRate.denominator).toBe(1);

  const oct = await runAction(statActions, store, 'admin-openid', 'stat.query', {
    month: '2026-10'
  });
  expect(oct.activities.total).toBe(0);
  expect(oct.tasks.total).toBe(0);
});

test('R15：干事本人参与也按同一发布月份限定', async () => {
  const store = seed();
  const nov = await runAction(statActions, store, 'M1-openid', 'stat.query', { month: '2026-11' });
  expect(nov.participation).toEqual({ pairs: 1, members: 1 });

  const oct = await runAction(statActions, store, 'M1-openid', 'stat.query', { month: '2026-10' });
  expect(oct.participation).toEqual({ pairs: 0, members: 0 });
});
