/** CR-003：真实页面→服务→权限分发→内存事务；不访问线上。 */
const { seed, groups, call } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
let store, actor, app, dialogs;

beforeEach(() => {
  store = seed();
  actor = 'applicant';
  app = { globalData: {} };
  dialogs = [];
  global.getApp = () => app;
  global.wx = {
    cloud: {
      callFunction: async ({ name, data }) => {
        try {
          return {
            result: {
              ok: true,
              data: await runAction(groups[name], store, 'wx-' + actor, data.action, data)
            }
          };
        } catch (e) {
          return { result: { ok: false, error: { code: e.code || 'GEN_INTERNAL' } } };
        }
      }
    },
    showToast: jest.fn(),
    switchTab: jest.fn(),
    reLaunch: jest.fn(),
    stopPullDownRefresh: jest.fn(),
    showModal: jest.fn((o) =>
      dialogs.push(Promise.resolve(o.success({ confirm: true, content: '请填写真实姓名' })))
    )
  };
});

function pageAt(route) {
  let page;
  global.Page = (def) => {
    page = def;
  };
  jest.isolateModules(() => require('../../miniprogram/pages/' + route + '.js'));
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = (patch) => Object.assign(page.data, patch);
  page.route = 'pages/' + route;
  page.getTabBar = () => ({ sync: jest.fn() });
  if (page.onLoad) page.onLoad({});
  return page;
}
const change = (value) => ({ detail: { value } });

test('US1：申请人填写→待审→刷新保持待审，不获得后台入口', async () => {
  const page = pageAt('login/login');
  await page.onShow();
  expect(page.data.application).toBeNull();
  expect(page.data.legacyOpen).toBe(false);
  page.onNameInput(change('新成员'));
  page.onDeptChange(change(1));
  await page.onSubmitApplication();
  expect(page.data.application.status).toBe('pending');
  await page.onRefresh();
  expect(page.data.application.name).toBe('新成员');
  expect(wx.switchTab).not.toHaveBeenCalled();
  const admin = pageAt('admin/admin');
  await admin.onShow();
  expect(admin.data.accessAllowed).toBe(false);
  expect(wx.reLaunch).toHaveBeenCalled();
});

test('US2/US3：管理页面批量分配，其中一人显式关联旧档案，批准后进入任务首页', async () => {
  const a = (
    await call(store, 'applicant', 'auth.submitJoinApplication', {
      name: '张同学',
      requestedDepartment: 'image'
    })
  ).application;
  const b = (
    await call(store, 'applicant2', 'auth.submitJoinApplication', {
      name: '李同学',
      requestedDepartment: 'office'
    })
  ).application;
  actor = 'owner';
  const admin = pageAt('admin/admin');
  await admin.onShow();
  expect(admin.data.applications).toHaveLength(2);
  expect(admin.data.linkOptions.some((o) => o.value === 'staff')).toBe(false);
  expect(admin.data.linkOptions.some((o) => o.value === 'owner')).toBe(false);
  admin.onSelectApplications(change([a._id, b._id]));
  admin.onApprovalDeptChange(change(1));
  admin.onApprovalRolesChange(change(['image_staff']));
  admin.onLinkChange({
    detail: { value: admin.data.linkOptions.findIndex((o) => o.value === 'target') },
    currentTarget: { dataset: { id: b._id } }
  });
  await admin.onApproveApplications();
  expect(admin.data.applications).toHaveLength(0);
  expect(admin.data.selectedCount).toBe(0);
  expect((await store.get('members', 'target')).name).toBe('target');
  actor = 'applicant2';
  const login = pageAt('login/login');
  await login.onShow();
  expect(wx.switchTab).toHaveBeenLastCalledWith({ url: '/pages/tasks/tasks' });
});

test('US2：管理员退回后，申请人看到原因并重新提交新轮次', async () => {
  const login = pageAt('login/login');
  await login.onShow();
  login.setData({ name: '临时姓名', requestedDepartment: 'image' });
  await login.onSubmitApplication();
  actor = 'owner';
  const admin = pageAt('admin/admin');
  await admin.onShow();
  admin.onRejectApplication({ currentTarget: { dataset: { id: admin.data.applications[0]._id } } });
  expect(admin.data.rejectAppSheetOpen).toBe(true);
  expect(admin.data.rejectAppReason).toBe('');
  await admin.onConfirmRejectApp();
  expect(admin.data.applications).toHaveLength(1);
  admin.onRejectAppReasonInput(change('请填写真实姓名'));
  await admin.onConfirmRejectApp();
  expect(admin.data.rejectAppSheetOpen).toBe(false);
  expect(admin.data.applications).toHaveLength(0);
  actor = 'applicant';
  await login.onRefresh();
  expect(login.data.application.reason).toBe('请填写真实姓名');
  login.onNameInput(change('正确姓名'));
  await login.onSubmitApplication();
  expect(login.data.application).toMatchObject({ status: 'pending', version: 2, name: '正确姓名' });
});

test('US1：断网保留申请表单；重复点击提交仅发送一次', async () => {
  const page = pageAt('login/login');
  await page.onShow();
  page.setData({ name: '未丢失的姓名', requestedDepartment: 'image' });
  const real = wx.cloud.callFunction;
  wx.cloud.callFunction = jest.fn().mockRejectedValue(new Error('offline'));
  await page.onRefresh();
  expect(page.data.name).toBe('未丢失的姓名');
  expect(page.data.errorMessage).toBeTruthy();
  let release;
  wx.cloud.callFunction = jest.fn(
    (args) =>
      new Promise((done) => {
        release = () => real(args).then(done);
      })
  );
  const pending = page.onSubmitApplication();
  await page.onSubmitApplication();
  expect(wx.cloud.callFunction).toHaveBeenCalledTimes(1);
  await release();
  await pending;
  expect(page.data.application.status).toBe('pending');
});

test('US3：管理员拒绝空选、缺身份与超过每批上限，保护所选状态', async () => {
  actor = 'owner';
  const page = pageAt('admin/admin');
  await page.onShow();
  await page.onApproveApplications();
  expect(wx.showToast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: '请选择1至5份申请' })
  );
  page.setData({ applications: [{ _id: 'a', version: 1, checked: true }], selectedCount: 1 });
  await page.onApproveApplications();
  expect(wx.showToast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: '请选择最终部门和业务角色' })
  );
  page.onSelectApplications(change(['a', 'b', 'c', 'd', 'e', 'f']));
  expect(page.data.selectedCount).toBe(1);
});
