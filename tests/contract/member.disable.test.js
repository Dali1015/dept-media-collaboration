/** F1：停用保护——不能停用自己，也不能停用最后一名在职管理员（owner）；前端本人行不显示「停用」。内存事务，不连线上。 */
const { seed, call, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');

describe('服务端 member.disableMember', () => {
  test('owner 停用自己被拒绝，状态与审计不变，之后仍可审核加入申请', async () => {
    const s = seed();
    await expect(
      call(s, 'owner', 'member.disableMember', { memberId: 'owner', reason: '误触' })
    ).rejects.toMatchObject({ code: 'AUTH_DENIED', message: 'cannot disable self' });
    expect((await s.get('members', 'owner')).status).toBe('active');
    expect(await s.find('auditLogs', { type: 'member_disable' })).toHaveLength(0);
    expect((await call(s, 'owner', 'auth.login')).bound).toBe(true);
    const { application } = await call(s, 'applicant', 'auth.submitJoinApplication', {
      name: '新人',
      requestedDepartment: 'image'
    });
    expect(application.status).toBe('pending');
  });

  test('最后一名在职管理员（owner）不能被停用，即使操作者不是本人', async () => {
    const s = seed();
    // 模拟另一名可管理成员的调用方（直接以 ctx 驱动，绕过 owner 唯一的能力判定）
    const { actions } = require('../../cloudfunctions/member/logic');
    await expect(
      actions['member.disableMember'](
        s,
        { memberId: 'otherAdmin', roles: ['admin'] },
        { memberId: 'owner' }
      )
    ).rejects.toMatchObject({ code: 'AUTH_DENIED', message: 'cannot disable last active admin' });
    expect((await s.get('members', 'owner')).status).toBe('active');
  });

  test('非 owner 的历史 admin 角色成员与普通成员仍可正常停用', async () => {
    const s = seed();
    await call(s, 'owner', 'member.disableMember', { memberId: 'otherAdmin' });
    await call(s, 'owner', 'member.disableMember', { memberId: 'staff' });
    expect((await s.get('members', 'otherAdmin')).status).toBe('disabled');
    expect((await s.get('members', 'staff')).status).toBe('disabled');
  });
});

describe('前端成员列表', () => {
  let store;
  beforeEach(() => {
    store = seed();
    global.getApp = () => ({ globalData: {} });
    global.wx = {
      cloud: {
        callFunction: async ({ name, data }) => {
          try {
            return {
              result: {
                ok: true,
                data: await runAction(groups[name], store, 'wx-owner', data.action, data)
              }
            };
          } catch (error) {
            return { result: { ok: false, error: { code: error.code || 'GEN_INTERNAL' } } };
          }
        }
      },
      showToast: jest.fn(),
      switchTab: jest.fn(),
      reLaunch: jest.fn(),
      stopPullDownRefresh: jest.fn(),
      showModal: jest.fn()
    };
  });

  test('本人（owner）一行不显示「停用」，其他在职成员显示，已停用成员不显示', async () => {
    await store.update('members', 'staff2', { status: 'disabled' });
    let page;
    global.Page = (definition) => {
      page = definition;
    };
    jest.isolateModules(() => require('../../miniprogram/pages/admin/admin.js'));
    page.data = JSON.parse(JSON.stringify(page.data));
    page.setData = (patch) => Object.assign(page.data, patch);
    page.route = 'pages/admin/admin';
    page.getTabBar = () => ({ sync: jest.fn() });
    if (page.onLoad) page.onLoad({});
    await page.onShow();
    const row = (id) => page.data.members.find((m) => m._id === id);
    expect(page.data.currentMemberId).toBe('owner');
    expect(row('owner').canDisable).toBe(false);
    expect(row('staff').canDisable).toBe(true);
    expect(row('staff2').canDisable).toBe(false);
  });

  test('模板按 canDisable 决定是否渲染「停用」', () => {
    const fs = require('fs');
    const wxml = fs.readFileSync(
      require.resolve('../../miniprogram/pages/admin/admin.wxml'),
      'utf8'
    );
    const block = wxml.slice(
      wxml.indexOf('bindtap="onDisable"') - 300,
      wxml.indexOf('bindtap="onDisable"')
    );
    expect(block).toContain('wx:if="{{item.canDisable}}"');
  });
});
