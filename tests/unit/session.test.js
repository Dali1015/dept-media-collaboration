jest.mock('../../miniprogram/services/auth', () => ({ profile: jest.fn() }));
const auth = require('../../miniprogram/services/auth');
const { withGuard } = require('../../miniprogram/utils/session');
const { homePath, tabsFor } = require('../../miniprogram/utils/navigation');
const { capabilitiesFor } = require('../../cloudfunctions/_shared/profile');

const profile = (roles) => ({ memberId: 'viewer', roles, capabilities: capabilitiesFor(roles) });
let app;
beforeEach(() => {
  jest.clearAllMocks();
  app = { globalData: {} };
  global.getApp = () => app;
  global.wx = { switchTab: jest.fn(), reLaunch: jest.fn(), stopPullDownRefresh: jest.fn() };
});

test.each([
  ['admin', '/pages/admin/admin', ['成员', '通知']],
  ['admin_department', '/pages/activities/activities', ['活动', '任务', '通知', '统计']],
  ['image_director', '/pages/activities/activities', ['活动', '任务', '通知', '统计']],
  ['image_staff', '/pages/tasks/tasks', ['任务', '通知', '统计']]
])('CR002: %s 使用对应首页及导航', (role, home, tabs) => {
  expect(homePath(profile([role]))).toBe(home);
  expect(tabsFor(profile([role])).map((t) => t.text)).toEqual(tabs);
});

test('兼任权限合并，纯管理员不自动具备业务页面', () => {
  expect(tabsFor(profile(['admin', 'image_director'])).map((t) => t.text)).toEqual([
    '成员',
    '活动',
    '任务',
    '通知',
    '统计'
  ]);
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

test('身份请求完成前隐藏内容，成功后才允许载入后台数据', async () => {
  let resolve;
  auth.profile.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    })
  );
  const { page, load } = guarded('manageMembers');
  const pending = page.onShow();
  expect(page.data.accessAllowed).toBe(false);
  expect(page.data.sessionReady).toBe(false);
  expect(load).not.toHaveBeenCalled();
  resolve(profile(['admin']));
  await pending;
  expect(load).toHaveBeenCalledTimes(1);
  expect(page.data.sessionReady).toBe(true);
  expect(page.data.accessAllowed).toBe(true);
});

test.each(['admin_department', 'image_director', 'image_staff'])(
  '直接打开后台：%s 不载入成员，也不接受缓存管理员身份',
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

test('每次显示刷新角色，清理上次成员与明文凭证', async () => {
  const { page, load } = guarded('manageMembers');
  auth.profile.mockResolvedValue(profile(['admin']));
  await page.onShow();
  page.setData({ members: [{ name: '旧资料' }], issuedToken: 'secret' });
  auth.profile.mockResolvedValue(profile(['image_staff']));
  await page.onShow();
  expect(page.data.members).toEqual([]);
  expect(page.data.issuedToken).toBe('');
  expect(page.data.accessAllowed).toBe(false);
  expect(load).toHaveBeenCalledTimes(1);
});

test('身份查询失败时拒绝展示；停用或未绑定重新进入登录', async () => {
  const { page, load } = guarded('viewTasks');
  auth.profile.mockRejectedValue({ code: 'AUTH_DISABLED' });
  await page.onShow();
  expect(page.data.accessAllowed).toBe(false);
  expect(load).not.toHaveBeenCalled();
  expect(app.globalData.session).toBeNull();
  expect(wx.reLaunch).toHaveBeenCalledWith({ url: '/pages/login/login' });
});

test('离开页面后的迟到身份响应不能重新打开受保护内容', async () => {
  let resolve;
  auth.profile.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    })
  );
  const { page, load } = guarded('manageMembers');
  const pending = page.onShow();
  page.onHide();
  resolve(profile(['admin']));
  await pending;
  expect(page.data.accessAllowed).toBe(false);
  expect(load).not.toHaveBeenCalled();
});
