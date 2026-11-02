/**
 * 入口参数契约回归测试（R01）。
 * 覆盖：前端 services → cloud.callFunction → 云函数 handleEvent → runAction → action 全链路。
 * 契约：wx.cloud.callFunction({ name, data: { action, ...payload } })，业务参数与 action 同层。
 */

const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');
const activityActions = require('../../cloudfunctions/activity/logic').actions;
const claimActions = require('../../cloudfunctions/claim/logic').actions;
const statActions = require('../../cloudfunctions/stat/logic').actions;
const { handleEvent, extractPayload } = require('../../cloudfunctions/_shared/serve');

function seed(extra = {}) {
  const base = {
    members: [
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
        _id: 'staff',
        name: '干事',
        department: 'image',
        roles: [ROLES.IMAGE_STAFF],
        status: 'active'
      }
    ],
    wechatBindings: [
      { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
      { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
      { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
    ],
    activities: [],
    tasks: [],
    taskParticipants: []
  };
  return new FakeStore(Object.assign(base, extra || {}));
}

test('extractPayload 剥离 action 且保留同层业务参数，不修改原 event', () => {
  const event = { action: 'activity.createActivity', name: '校庆', place: '操场' };
  expect(extractPayload(event)).toEqual({ name: '校庆', place: '操场' });
  expect(event.action).toBe('activity.createActivity');
  expect(event.name).toBe('校庆');
});

test('R01 回归：同层参数经入口进入 action，创建活动成功', async () => {
  const store = seed();
  const event = {
    action: 'activity.createActivity',
    name: '校庆拍摄',
    form: '现场拍摄',
    time: '2026-11-01',
    place: '操场',
    host: '行政部',
    mediaRequirement: '照片+视频'
  };
  const res = await handleEvent(activityActions, store, 'admin-openid', event, 'activity');
  expect(res.ok).toBe(true);
  expect(res.data.activityId).toBeTruthy();
  const a = await store.get('activities', res.data.activityId);
  expect(a.name).toBe('校庆拍摄');
  expect(a.place).toBe('操场');
  expect(a.reviewStatus).toBe('draft');
});

test('R01 回归：任务认领参数（taskId）经入口到达 action', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none'
      }
    ],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'open_claim',
        quota: 2,
        publishStatus: 'published',
        status: 'pending_arrange',
        required: true
      }
    ]
  });
  const res = await handleEvent(claimActions, store, 'staff-openid', {
    action: 'claim.claimTask',
    taskId: 't1'
  });
  expect(res.ok).toBe(true);
  expect(store.data.taskParticipants.size).toBe(1);
});

test('R01 回归：按月统计的 month 参数不被丢弃', async () => {
  const store = seed({
    activities: [
      {
        _id: 'act-sep',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        createdAt: new Date(2026, 8, 15)
      }
    ]
  });
  const res = await handleEvent(statActions, store, 'director-openid', {
    action: 'stat.query',
    month: '2026-09'
  });
  expect(res.ok).toBe(true);
  expect(res.data.activities.total).toBe(1);
});

test('前端 services → cloud.js → 入口全链路：创建活动参数不丢失', async () => {
  const store = seed();
  const app = { globalData: {} };
  global.getApp = () => app;
  global.wx = {
    cloud: {
      callFunction: async ({ name, data }) => ({
        result: await handleEvent(activityActions, store, 'admin-openid', data, name)
      })
    }
  };
  const activitySvc = require('../../miniprogram/services/activity');
  const data = await activitySvc.createActivity({
    name: '迎新拍摄',
    form: '现场拍摄',
    time: '2026-09-01',
    place: '礼堂',
    host: '行政部',
    mediaRequirement: '照片'
  });
  expect(data.activityId).toBeTruthy();
  const a = await store.get('activities', data.activityId);
  expect(a.name).toBe('迎新拍摄');
  delete global.wx;
  delete global.getApp;
});
