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
  expect(page.data.assignSheetOpen).toBe(true);
  page.onPickAssignMember({ currentTarget: { dataset: { id: 'staff' } } });
  await page.onConfirmAssign();
  expect(page.data.assignSheetOpen).toBe(false);
  expect((await store.get('tasks', 'assigned')).activeParticipantMemberIds).toContain('staff');
  expect(calls).toContain('task.assignParticipant');
});

test('负责人分派抽屉突破 ActionSheet 6 人限制：8 名干事均可展示并分派第 8 人', async () => {
  for (let i = 3; i <= 6; i++) {
    await store.setDoc('members', 'staff' + i, {
      _id: 'staff' + i,
      name: '干事' + i,
      department: 'image',
      roles: ['image_staff'],
      status: 'active'
    });
  }
  actor = 'director';
  const page = pageAt('tasks/tasks');
  await page.onShow();
  expect(page.data.staffMembers).toHaveLength(8);
  page.onPickActivity({ detail: { value: 0 } });
  page.onAssign({ currentTarget: { dataset: { id: 'assigned' } } });
  expect(page.data.assignFilteredCandidates).toHaveLength(8);
  page.onPickAssignMember({ currentTarget: { dataset: { id: 'staff6' } } });
  await page.onConfirmAssign();
  expect((await store.get('tasks', 'assigned')).activeParticipantMemberIds).toContain('staff6');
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

test.each([
  ['owner', ['admin/admin', 'notifications/notifications']],
  [
    'office',
    ['activities/activities', 'tasks/tasks', 'notifications/notifications', 'statistics/statistics']
  ],
  [
    'director',
    ['activities/activities', 'tasks/tasks', 'notifications/notifications', 'statistics/statistics']
  ],
  ['staff', ['tasks/tasks', 'notifications/notifications', 'statistics/statistics']]
])('正常切页：%s 连续切换只确认一次身份，之后不退回身份加载', async (identity, routes) => {
  actor = identity;
  const pages = routes.map(pageAt);
  let previous;
  for (let round = 0; round < 3; round++) {
    for (const page of pages) {
      if (previous) previous.onHide();
      const pending = page.onShow();
      if (previous) expect(page.data.sessionReady).toBe(true);
      await pending;
      expect(page.data.accessAllowed).toBe(true);
      previous = page;
    }
  }
  expect(calls.filter((action) => action === 'auth.profile')).toHaveLength(1);
  expect(wx.reLaunch).not.toHaveBeenCalled();
});

test('新鲜缓存不绕过后端：成员权限撤回后拒绝业务调用并后台更新界面', async () => {
  actor = 'owner';
  const page = pageAt('admin/admin');
  await page.onShow();
  expect(page.data.members.length).toBeGreaterThan(0);
  await store.update('members', 'owner', { roles: ['image_staff'] });
  await page.onShow();
  await page.sessionRefresh;
  expect(page.data.accessAllowed).toBe(false);
  expect(page.data.members).toEqual([]);
  expect(calls.filter((action) => action === 'auth.profile')).toHaveLength(2);
  expect(wx.reLaunch).not.toHaveBeenCalled();
});

test('业务请求发现停用时立即清理缓存及隐藏页面，不等刷新间隔', async () => {
  actor = 'owner';
  const admin = pageAt('admin/admin');
  await admin.onShow();
  admin.onHide();
  await store.update('members', 'owner', { status: 'disabled' });
  const notifications = pageAt('notifications/notifications');
  await notifications.onShow();
  expect(admin.data.members).toEqual([]);
  expect(admin.data.accessAllowed).toBe(false);
  expect(notifications.data.accessAllowed).toBe(false);
  expect(wx.reLaunch).toHaveBeenCalledTimes(1);
});

test('身份确认完成、业务请求仍在等待时已显示页面；返回任务页保留表单与列表', async () => {
  actor = 'office';
  const page = pageAt('activities/activities');
  await page.onShow();
  page.setData({ name: '还没有保存的活动名称' });
  page.onHide();
  const request = wx.cloud.callFunction;
  let resolve;
  wx.cloud.callFunction = (args) =>
    args.data.action === 'activity.list'
      ? new Promise((done) => {
          resolve = () => request(args).then(done);
        })
      : request(args);
  const pending = page.onShow();
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.loading).toBe(true);
  expect(page.data.activities.length).toBeGreaterThan(0);
  expect(page.data.name).toBe('还没有保存的活动名称');
  resolve();
  await pending;
  expect(page.data.name).toBe('还没有保存的活动名称');
});

test('角色改变后迟到的旧业务响应不能覆盖新身份的任务范围', async () => {
  actor = 'director';
  const page = pageAt('tasks/tasks');
  // 模拟小程序运行时已绑定页面方法，验证读取上下文仍正确隔离写回。
  for (const key of Object.keys(page)) {
    if (typeof page[key] === 'function') page[key] = page[key].bind(page);
  }
  await page.onShow();
  const request = wx.cloud.callFunction;
  let release, captured;
  const snapshotReady = new Promise((done) => {
    captured = done;
  });
  let delayed = true;
  wx.cloud.callFunction = async (args) => {
    if (args.data.action === 'task.list' && delayed) {
      delayed = false;
      const snapshot = await request(args);
      captured();
      return new Promise((done) => {
        release = () => done(snapshot);
      });
    }
    return request(args);
  };
  const oldLoad = page.onShow();
  await snapshotReady;
  await store.update('members', 'director', { roles: ['image_staff'] });
  const { callFunction } = require('../../miniprogram/services/cloud');
  await expect(callFunction('task', 'task.createTask', {})).rejects.toMatchObject({
    code: 'AUTH_DENIED'
  });
  await page.sessionRefresh;
  // 后台身份变化触发的业务重新加载不需要阻塞原切页。
  for (let i = 0; i < 30; i++) await Promise.resolve();
  release();
  await oldLoad;
  expect(page.data.capabilities.manageTasks).toBe(false);
  expect(page.data.tasks.map((task) => task._id)).toEqual(['open']);
  expect(page.data.tasks.every((task) => !task.viewer.canAssign)).toBe(true);
});

test('010 排班套餐连点只生成一组草稿，提交中不关闭且不自动发布', async () => {
  actor = 'director';
  const page = pageAt('tasks/tasks');
  await page.onShow();
  page.onPickActivity({ detail: { value: 0 } });
  page.onOpenPackSheet();
  page.setData({ selectedPackId: 'meeting_std' });
  const first = page.onApplyPack();
  page.onClosePackSheet();
  expect(page.data.packCreating).toBe(true);
  expect(page.data.packSheetOpen).toBe(true);
  await Promise.all([first, page.onApplyPack()]);
  const drafts = await store.find('tasks', { publishStatus: 'draft' });
  expect(drafts).toHaveLength(2);
  expect(drafts.map((t) => t.name).sort()).toEqual(['活动全程摄像', '活动现场摄影']);
  expect(page.data.packCreating).toBe(false);
  expect(page.data.packSheetOpen).toBe(false);
});
