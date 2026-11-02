/**
 * T015 契约测试：无邀请不可注册、不可自提权、不自动设为管理员。
 * 关联：AUTH-005、NFR-001、SC-001。
 */

const authActions = require('../../cloudfunctions/auth/logic').actions;
const memberActions = require('../../cloudfunctions/member/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { hashToken, newToken } = require('../../cloudfunctions/_shared/token');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

test('无有效凭证（token 不存在）不可绑定（INV_UNVERIFIED）', async () => {
  const store = new FakeStore({
    members: [
      { _id: 'm1', name: '张三', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    invitations: [],
    wechatBindings: []
  });

  await expect(
    runAction(authActions, store, 'openid-1', 'auth.bindInvitation', { token: newToken() })
  ).rejects.toMatchObject({ code: 'INV_UNVERIFIED' });
});

test('凭证未核验不可绑定（INV_UNVERIFIED）', async () => {
  const token = newToken();
  const store = new FakeStore({
    members: [
      { _id: 'm1', name: '张三', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    invitations: [
      {
        _id: 'inv1',
        targetMemberId: 'm1',
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 3600 * 1000),
        verifiedAssertion: null,
        status: 'unused',
        issuedBy: 'a1'
      }
    ],
    wechatBindings: []
  });

  await expect(
    runAction(authActions, store, 'openid-1', 'auth.bindInvitation', { token })
  ).rejects.toMatchObject({
    code: 'INV_UNVERIFIED'
  });
});

test('非管理员不可创建成员（不可自行注册）', async () => {
  const store = new FakeStore({
    members: [
      {
        _id: 'staff',
        name: '干事',
        department: 'image',
        roles: [ROLES.IMAGE_STAFF],
        status: 'active'
      }
    ],
    wechatBindings: [{ _id: 'b1', memberId: 'staff', openid: 'staff-openid', status: 'active' }]
  });

  await expect(
    runAction(memberActions, store, 'staff-openid', 'member.createMember', {
      name: '越权者',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF]
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('管理员不可修改自己的角色（不可自提权）', async () => {
  const store = new FakeStore({
    members: [
      { _id: 'admin', name: '管理员', department: 'office', roles: [ROLES.ADMIN], status: 'active' }
    ],
    wechatBindings: [{ _id: 'b1', memberId: 'admin', openid: 'admin-openid', status: 'active' }],
    invitations: [],
    configs: [{ _id: 'firstAdminInitialized', value: { memberId: 'admin' } }]
  });

  await expect(
    runAction(memberActions, store, 'admin-openid', 'member.updateMember', {
      memberId: 'admin',
      roles: [ROLES.ADMIN, ROLES.IMAGE_DIRECTOR]
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('未绑定 openid 登录仅返回未绑定，不自动创建管理员', async () => {
  const store = new FakeStore({
    members: [],
    invitations: [],
    wechatBindings: []
  });

  const result = await runAction(authActions, store, 'ghost-openid', 'auth.login', {});
  expect(result.bound).toBe(false);
  // R04：未绑定身份获得短期绑定码，用于管理员线下核验实际申请人。
  expect(result.bindCode).toBeTruthy();
  expect(result.bindCodeExpiresAt).toBeInstanceOf(Date);

  const members = await store.find('members', {});
  expect(members.length).toBe(0);
});
