jest.mock('../../miniprogram/services/auth', () => ({ profile: jest.fn() }));
const auth = require('../../miniprogram/services/auth');
const { withGuard, remember } = require('../../miniprogram/utils/session');
const { homePath, tabsFor } = require('../../miniprogram/utils/navigation');
const { capabilitiesFor } = require('../../cloudfunctions/_shared/profile');

const profile = (roles) => ({ memberId: 'viewer', roles, capabilities: capabilitiesFor(roles) });
let app;
beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  app = { globalData: {} };
  global.getApp = () => app;
  global.wx = { switchTab: jest.fn(), reLaunch: jest.fn(), stopPullDownRefresh: jest.fn() };
});

test.each([
  ['admin', '/pages/admin/admin', ['通知', '成员']],
  ['admin_department', '/pages/activities/activities', ['活动', '任务', '通知', '统计']],
  ['image_director', '/pages/activities/activities', ['活动', '任务', '通知', '统计']],
  ['image_staff', '/pages/tasks/tasks', ['任务', '通知', '统计']]
])('CR002: %s 使用对应首页及导航', (role, home, tabs) => {
  expect(homePath(profile([role]))).toBe(home);
  expect(tabsFor(profile([role])).map((t) => t.text)).toEqual(tabs);
});

test('兼任权限合并，纯管理员不自动具备业务页面', () => {
  expect(tabsFor(profile(['admin', 'image_director'])).map((t) => t.text)).toEqual([
    '活动',
    '任务',
    '通知',
    '统计',
    '成员'
  ]);
  expect(homePath(profile(['admin', 'image_director']))).toBe('/pages/activities/activities');
  expect(tabsFor(null)).toEqual([]);
  expect(homePath(profile([]))).toBe('');
});

function guarded(capability) {
  const load = jest.fn();
  const tab = { sync: jest.fn() };
  const definition = withGuard(capability, {
    data: { members: [], issuedToken: '' },
    onShow: load
  });
  const page = {
    ...definition,
    data: { ...definition.data },
    route: 'pages/admin/admin',
    setData(patch) {
      Object.assign(this.data, patch);
    },
    getTabBar: () => tab
  };
  return { page, load, tab };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test('首次身份确认后立即显示页面，不再等业务请求结束', async () => {
  const identity = deferred(),
    business = deferred();
  auth.profile.mockReturnValue(identity.promise);
  const { page, load } = guarded('manageMembers');
  load.mockReturnValue(business.promise);
  const pending = page.onShow();
  expect(page.data.sessionReady).toBe(false);
  identity.resolve(profile(['admin']));
  for (let i = 0; i < 6; i++) await Promise.resolve();
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.accessAllowed).toBe(true);
  business.resolve();
  await pending;
});

test('登录已确认的身份切入第一个页面时直接显示，不重复查询身份', async () => {
  remember(profile(['admin']));
  const { page, load } = guarded('manageMembers');
  const pending = page.onShow();
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.accessAllowed).toBe(true);
  expect(auth.profile).not.toHaveBeenCalled();
  await pending;
  expect(load).toHaveBeenCalledTimes(1);
});

test('切走再回来保留列表与输入，不出现身份加载或清空导航', async () => {
  remember(profile(['admin']));
  const { page, tab } = guarded('manageMembers');
  await page.onShow();
  page.setData({ members: [{ name: '已加载成员' }], name: '未保存输入', issuedToken: 'secret' });
  page.onHide();
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.issuedToken).toBe('');
  await page.onShow();
  expect(page.data.members).toEqual([{ name: '已加载成员' }]);
  expect(page.data.name).toBe('未保存输入');
  expect(auth.profile).not.toHaveBeenCalled();
  expect(tab.sync.mock.calls.every(([identity]) => !!identity)).toBe(true);
});

test.each(['admin_department', 'image_director', 'image_staff'])(
  '直接打开后台：%s 不载入成员，也不信任任意写入的缓存',
  async (role) => {
    app.globalData.session = profile(['admin']);
    auth.profile.mockResolvedValue(profile([role]));
    const { page, load } = guarded('manageMembers');
    await page.onShow();
    expect(page.data.accessAllowed).toBe(false);
    expect(load).not.toHaveBeenCalled();
    expect(page.data.members).toEqual([]);
  }
);

test('身份超过刷新间隔时保留界面，在后台复核并收回已撤销角色', async () => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  remember(profile(['admin']));
  const { page, load } = guarded('manageMembers');
  await page.onShow();
  page.setData({ members: [{ name: '旧资料' }], issuedToken: 'secret' });
  const response = deferred();
  Date.now.mockReturnValue(now + 31000);
  auth.profile.mockReturnValue(response.promise);
  const pending = page.onShow();
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.members).toHaveLength(1);
  response.resolve(profile(['image_staff']));
  await page.sessionRefresh;
  await pending;
  expect(page.data.members).toEqual([]);
  expect(page.data.issuedToken).toBe('');
  expect(page.data.accessAllowed).toBe(false);
  expect(load).toHaveBeenCalledTimes(2);
});

test('相邻页面共享尚未完成的身份请求，旧页面不被迟到响应打开', async () => {
  const response = deferred();
  auth.profile.mockReturnValue(response.promise);
  const first = guarded('manageMembers'),
    second = guarded('viewTasks');
  const one = first.page.onShow();
  first.page.onHide();
  const two = second.page.onShow();
  for (let i = 0; i < 3; i++) await Promise.resolve();
  expect(auth.profile).toHaveBeenCalledTimes(1);
  response.resolve(profile(['image_staff']));
  await Promise.all([one, two]);
  expect(first.page.data.accessAllowed).toBe(false);
  expect(first.load).not.toHaveBeenCalled();
  expect(second.page.data.accessAllowed).toBe(true);
});

test('后台身份请求网络失败时保留已确认内容，不退出登录', async () => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  remember(profile(['admin']));
  const { page } = guarded('manageMembers');
  await page.onShow();
  page.setData({ members: [{ name: '已加载' }] });
  Date.now.mockReturnValue(now + 31000);
  auth.profile.mockRejectedValue(new Error('network unavailable'));
  await page.onShow();
  await page.sessionRefresh;
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.accessAllowed).toBe(true);
  expect(page.data.members).toHaveLength(1);
  expect(wx.reLaunch).not.toHaveBeenCalled();
});

test('明确停用时清理所有已加载页面并重新登录', async () => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  remember(profile(['admin']));
  const first = guarded('manageMembers'),
    second = guarded('viewNotifications');
  await first.page.onShow();
  first.page.setData({ members: [{ name: '旧资料' }] });
  first.page.onHide();
  await second.page.onShow();
  Date.now.mockReturnValue(now + 31000);
  auth.profile.mockRejectedValue({ code: 'AUTH_DISABLED' });
  await second.page.onShow();
  await second.page.sessionRefresh;
  expect(first.page.data.members).toEqual([]);
  expect(first.page.data.accessAllowed).toBe(false);
  expect(second.page.data.accessAllowed).toBe(false);
  expect(app.globalData.session).toBeNull();
  expect(wx.reLaunch).toHaveBeenCalledTimes(1);
});

test('离开后尚未确认的页面不会被迟到身份请求显示', async () => {
  const response = deferred();
  auth.profile.mockReturnValue(response.promise);
  const { page, load } = guarded('manageMembers');
  const pending = page.onShow();
  page.onHide();
  response.resolve(profile(['admin']));
  await pending;
  expect(page.data.accessAllowed).toBe(false);
  expect(load).not.toHaveBeenCalled();
});

test('会话已清理时，迟到的成功身份响应不能重新写回', async () => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  remember(profile(['admin']));
  const { page } = guarded('manageMembers');
  await page.onShow();
  const response = deferred();
  Date.now.mockReturnValue(now + 31000);
  auth.profile.mockReturnValue(response.promise);
  await page.onShow();
  require('../../miniprogram/utils/session-state').invalidate();
  response.resolve(profile(['admin']));
  await page.sessionRefresh;
  expect(app.globalData.session).toBeNull();
  expect(page.data.accessAllowed).toBe(false);
});

test('已经确认新身份时，旧身份请求的迟到失败不能清理新会话', async () => {
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now);
  remember(profile(['admin']));
  const { page } = guarded('manageMembers');
  await page.onShow();
  const response = deferred();
  Date.now.mockReturnValue(now + 31000);
  auth.profile.mockReturnValue(response.promise);
  await page.onShow();
  remember(profile(['image_staff']));
  response.reject({ code: 'AUTH_DISABLED' });
  await page.sessionRefresh;
  expect(app.globalData.session.roles).toEqual(['image_staff']);
  expect(wx.reLaunch).not.toHaveBeenCalled();
});
