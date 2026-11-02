/** 实际页面 → services → 云函数权限分派 → 内存事务，不连接线上环境。 */
const { seed, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
groups.delivery = require('../../cloudfunctions/delivery/logic').actions;
groups.stat = require('../../cloudfunctions/stat/logic').actions;
let store, app, calls, actor, pendingDialogs;

beforeEach(() => {
  store = seed();
  app = { globalData: {} };
  calls = [];
  pendingDialogs = [];
  actor = 'staff';
  global.getApp = () => app;
  global.wx = {
    cloud: {
      callFunction: async ({ name, data }) => {
        calls.push(data.action);
        try {
          return {
            result: {
              ok: true,
              data: await runAction(groups[name], store, 'wx-' + actor, data.action, data)
            }
          };
        } catch (error) {
          return { result: { ok: false, error: { code: error.code || 'GEN_INTERNAL' } } };
        }
      }
    },
    showToast: jest.fn(),
    switchTab: jest.fn(),
    navigateTo: jest.fn(),
    reLaunch: jest.fn(),
    stopPullDownRefresh: jest.fn(),
    showActionSheet: jest.fn((options) => options.success({ tapIndex: 0 })),
    showModal: jest.fn((options) => {
      pendingDialogs.push(Promise.resolve(options.success({ confirm: true, content: '确认' })));
    })
  };
});

function pageAt(route) {
  let page;
  global.Page = (definition) => {
    page = definition;
  };
  jest.isolateModules(() => {
    require('../../miniprogram/pages/' + route + '.js');
  });
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = (patch) => Object.assign(page.data, patch);
  page.route = 'pages/' + route;
  page.getTabBar = () => ({ sync: jest.fn() });
  if (page.onLoad) page.onLoad({});
  return page;
}

test.each([
  ['owner', 'admin/admin', true],
  ['office', 'admin/admin', false],
  ['director', 'admin/admin', false],
  ['staff', 'admin/admin', false],
  ['otherAdmin', 'admin/admin', false],
  ['owner', 'activities/activities', false],
  ['office', 'activities/activities', true],
  ['staff', 'activities/activities', false],
  ['office', 'guidance/guidance', false],
  ['staff', 'review/review', false],
  ['office', 'delivery/delivery', false],
  ['director', 'guidance/guidance', true]
])('CR002 页面访问：%s → %s = %s', async (identity, route, allowed) => {
  actor = identity;
  const page = pageAt(route);
  await page.onShow();
  expect(page.data.accessAllowed).toBe(allowed);
  expect(page.data.sessionReady).toBe(true);
  if (!allowed) expect(calls).toEqual(['auth.profile']);
  expect(wx.showToast).not.toHaveBeenCalled();
});

test('纯干事任务页只取本人可见任务，开放任务显示活动名称与认领能力', async () => {
  const page = pageAt('tasks/tasks');
  await page.onShow();
  expect(calls).toEqual(['auth.profile', 'task.list']);
  expect(page.data.tasks).toHaveLength(1);
  expect(page.data.tasks[0]).toMatchObject({
    activityName: '中心活动',
    viewer: { canClaim: true, canAssign: false }
  });
  expect(page.data.capabilities.manageTasks).toBe(false);
  expect(wx.showToast).not.toHaveBeenCalled();
});

test('行政页面完整保存活动内容，调用不携带指导字段', async () => {
  actor = 'office';
  const page = pageAt('activities/activities');
  await page.onShow();
  expect(calls).not.toContain('guidance.listTypes');
  page.setData({
    name: '测试活动',
    form: '现场',
    time: '11-08 14:00',
    place: '礼堂',
    host: '主办方',
    mediaRequirement: '摄影'
  });
  await page.onSave();
  const created = (await store.find('activities', { name: '测试活动' }))[0];
  expect(created).toBeTruthy();
  expect(created).not.toHaveProperty('guidanceTypeId');
});

test('负责人实际页面选择模板并按真实成员列表完成分派', async () => {
  actor = 'director';
  const page = pageAt('tasks/tasks');
  await page.onShow();
  page.onPickActivity({ detail: { value: 0 } });
  await page.onPickGuidance({ detail: { value: 1 } });
  expect((await store.get('activities', 'act')).guidanceTemplateId).toBe('template');
  page.onAssign({ currentTarget: { dataset: { id: 'assigned' } } });
  await Promise.all(pendingDialogs);
  expect((await store.get('tasks', 'assigned')).activeParticipantMemberIds).toContain('staff');
  expect(calls).toContain('task.assignParticipant');
});

test('补充需求从活动跳转到完整安排页，发布人数和模式由负责人填写', async () => {
  actor = 'director';
  await store.update('activities', 'act', {
    closeStatus: 'closed',
    closedAt: new Date('2026-11-01T00:00:00Z')
  });
  const supplement = await runAction(groups.supplement, store, 'wx-office', 'supplement.create', {
    originActivityId: 'act',
    requirement: '补拍'
  });
  app.globalData.pendingTaskActivityId = supplement.supplementActivityId;
  const page = pageAt('tasks/tasks');
  await page.onShow();
  expect(page.data.selectedActivity._id).toBe(supplement.supplementActivityId);
  page.setData({ name: '补拍合影', deliverables: 'photo', quota: '4', modeIndex: 1 });
  await page.onSave();
  const tasks = await store.find('tasks', { activityId: supplement.supplementActivityId });
  expect(tasks[0]).toMatchObject({ quota: 4, mode: 'open_claim', publishStatus: 'published' });
  expect((await store.get('activities', 'act')).closeStatus).toBe('closed');
});
