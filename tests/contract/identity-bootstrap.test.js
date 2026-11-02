/**
 * R03/R04 回归测试：
 * - 首位管理员只能凭部署注入的 BOOTSTRAP_TOKEN 受控初始化，未配置时 fail-closed；
 * - 邀请凭证绑定只允许线下核验过的申请人微信身份（绑定码对应 openid），转发无效。
 */

const configActions = require('../../cloudfunctions/config/logic').actions;
const authActions = require('../../cloudfunctions/auth/logic').actions;
const memberActions = require('../../cloudfunctions/member/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

const OLD_BOOTSTRAP = process.env.BOOTSTRAP_TOKEN;

afterEach(() => {
  if (OLD_BOOTSTRAP === undefined) delete process.env.BOOTSTRAP_TOKEN;
  else process.env.BOOTSTRAP_TOKEN = OLD_BOOTSTRAP;
});

test('R03：未配置 BOOTSTRAP_TOKEN 时候选人无法初始化（fail-closed）', async () => {
  delete process.env.BOOTSTRAP_TOKEN;
  const store = new FakeStore({ members: [], configs: [], wechatBindings: [] });
  await expect(
    runAction(configActions, store, 'any-openid', 'config.initFirstAdmin', {
      bootstrapToken: 'guessed',
      basis: '自述'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  expect(store.data.members.size).toBe(0);
});

test('R03：令牌错误或缺失均拒绝', async () => {
  process.env.BOOTSTRAP_TOKEN = 'boot-secret';
  const store = new FakeStore({ members: [], configs: [], wechatBindings: [] });
  await expect(
    runAction(configActions, store, 'any-openid', 'config.initFirstAdmin', { basis: '自述' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
  await expect(
    runAction(configActions, store, 'any-openid', 'config.initFirstAdmin', {
      bootstrapToken: 'wrong',
      basis: '自述'
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('R03：正确令牌可在无建档成员时创建首位管理员并绑定当前身份', async () => {
  process.env.BOOTSTRAP_TOKEN = 'boot-secret';
  const store = new FakeStore({ members: [], configs: [], wechatBindings: [] });

  const res = await runAction(configActions, store, 'boot-openid', 'config.initFirstAdmin', {
    bootstrapToken: 'boot-secret',
    basis: '部门负责人线下核验'
  });
  expect(res.memberId).toBeTruthy();

  const member = await store.get('members', res.memberId);
  expect(member.roles).toContain(ROLES.ADMIN);
  expect(member.bindingOpenid).toBe('boot-openid');

  const bindings = await store.find('wechatBindings', { openid: 'boot-openid', status: 'active' });
  expect(bindings.length).toBe(1);

  // 初始化后立即具备受保护 action 的访问能力，无需再走凭证绑定。
  const list = await runAction(memberActions, store, 'boot-openid', 'member.listMembers', {});
  expect(list.members.length).toBeGreaterThan(0);
});

test('R03：可指定已建档成员为首位管理员，且一次性守卫生效', async () => {
  process.env.BOOTSTRAP_TOKEN = 'boot-secret';
  const store = new FakeStore({
    members: [
      {
        _id: 'm1',
        name: '老王',
        department: 'office',
        roles: [ROLES.IMAGE_STAFF],
        status: 'active'
      }
    ],
    configs: [],
    wechatBindings: []
  });

  await runAction(configActions, store, 'boot-openid', 'config.initFirstAdmin', {
    bootstrapToken: 'boot-secret',
    basis: '线下核验',
    memberId: 'm1'
  });
  const member = await store.get('members', 'm1');
  expect(member.roles).toEqual([ROLES.IMAGE_STAFF, ROLES.ADMIN]);

  await expect(
    runAction(configActions, store, 'other-openid', 'config.initFirstAdmin', {
      bootstrapToken: 'boot-secret',
      basis: '再次尝试'
    })
  ).rejects.toMatchObject({ code: 'CONF_ALREADY_INIT' });
});

test('R04：凭证只允许申请人本人微信身份绑定，转发给他人无效', async () => {
  const store = new FakeStore({
    members: [
      { _id: 'admin', name: '行政', department: 'office', roles: [ROLES.ADMIN], status: 'active' },
      { _id: 'm1', name: '张三', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    wechatBindings: [
      { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' }
    ],
    configs: [{ _id: 'firstAdminInitialized', value: { memberId: 'admin' } }],
    invitations: [],
    bindCodes: []
  });

  const login = await runAction(authActions, store, 'applicant-openid', 'auth.login', {});
  expect(login.bound).toBe(false);
  expect(login.bindCode).toBeTruthy();

  const issued = await runAction(authActions, store, 'admin-openid', 'auth.issueInvitation', {
    targetMemberId: 'm1',
    expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    verifiedAssertion: { verifiedBy: '行政-李' },
    applicantCode: login.bindCode
  });

  // 被转发给另一个微信身份：身份不匹配，拒绝。
  await expect(
    runAction(authActions, store, 'intruder-openid', 'auth.bindInvitation', { token: issued.token })
  ).rejects.toMatchObject({ code: 'INV_UNVERIFIED' });

  // 申请人本人绑定成功。
  const bound = await runAction(authActions, store, 'applicant-openid', 'auth.bindInvitation', {
    token: issued.token
  });
  expect(bound.memberId).toBe('m1');
  const inv = await store.get('invitations', issued.invitationId);
  expect(inv.targetOpenid).toBe('applicant-openid');
  expect(inv.status).toBe('used');
});

test('R04：缺少或使用过期的申请人绑定码不得发放凭证', async () => {
  const store = new FakeStore({
    members: [
      { _id: 'admin', name: '行政', department: 'office', roles: [ROLES.ADMIN], status: 'active' },
      { _id: 'm1', name: '张三', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    wechatBindings: [
      { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' }
    ],
    configs: [{ _id: 'firstAdminInitialized', value: { memberId: 'admin' } }],
    invitations: [],
    bindCodes: []
  });

  const base = {
    targetMemberId: 'm1',
    expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    verifiedAssertion: { verifiedBy: '行政-李' }
  };

  await expect(
    runAction(authActions, store, 'admin-openid', 'auth.issueInvitation', base)
  ).rejects.toMatchObject({ code: 'INV_UNVERIFIED' });

  await expect(
    runAction(authActions, store, 'admin-openid', 'auth.issueInvitation', {
      ...base,
      applicantCode: 'NOPE0000'
    })
  ).rejects.toMatchObject({ code: 'INV_UNVERIFIED' });
});
