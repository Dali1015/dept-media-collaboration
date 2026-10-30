/**
 * T014 契约测试：邀请凭证一次性绑定（重复/并发/撤销/过期均不二次绑定）。
 * 关联：AUTH-002/003、CL-004、NFR-002、SC-002。
 */

const { actions } = require('../../cloudfunctions/auth/logic');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { hashToken, newToken } = require('../../cloudfunctions/_shared/token');
const {
  ROLES,
  MEMBER_STATUS,
  INVITATION_STATUS,
  BINDING_STATUS
} = require('../../cloudfunctions/_shared/constants');

function buildStore(targetId, token, invOverrides = {}, extra = {}) {
  return new FakeStore({
    members: [
      {
        _id: targetId,
        name: '张三',
        department: 'image',
        roles: [ROLES.IMAGE_STAFF],
        status: MEMBER_STATUS.ACTIVE
      }
    ],
    invitations: [
      {
        _id: 'inv1',
        targetMemberId: targetId,
        targetOpenid: 'openid-1',
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 3600 * 1000),
        verifiedAssertion: { verifiedBy: 'a1', method: '线下', verifiedAt: new Date() },
        status: INVITATION_STATUS.UNUSED,
        issuedBy: 'a1',
        ...invOverrides
      }
    ],
    wechatBindings: [],
    ...extra
  });
}

test('正常绑定：unused→used，并建立一条 active 微信绑定', async () => {
  const token = newToken();
  const store = buildStore('m1', token);

  const result = await runAction(actions, store, 'openid-1', 'auth.bindInvitation', { token });
  expect(result.memberId).toBe('m1');

  const inv = await store.get('invitations', 'inv1');
  expect(inv.status).toBe(INVITATION_STATUS.USED);

  const bindings = await store.find('wechatBindings', {
    memberId: 'm1',
    status: BINDING_STATUS.ACTIVE
  });
  expect(bindings.length).toBe(1);
  expect(bindings[0].openid).toBe('openid-1');
});

test('重复绑定：同一 token 第二次绑定被拒（INV_USED）', async () => {
  const token = newToken();
  const store = buildStore('m1', token);

  await runAction(actions, store, 'openid-1', 'auth.bindInvitation', { token });
  await expect(
    runAction(actions, store, 'openid-2', 'auth.bindInvitation', { token })
  ).rejects.toMatchObject({
    code: 'INV_USED'
  });
});

test('已撤销凭证不可绑定（INV_REVOKED）', async () => {
  const token = newToken();
  const store = buildStore('m1', token, { status: INVITATION_STATUS.REVOKED });

  await expect(
    runAction(actions, store, 'openid-1', 'auth.bindInvitation', { token })
  ).rejects.toMatchObject({
    code: 'INV_REVOKED'
  });
});

test('已过期凭证不可绑定（INV_EXPIRED）', async () => {
  const token = newToken();
  const store = buildStore('m1', token, { expiresAt: new Date(Date.now() - 1000) });

  await expect(
    runAction(actions, store, 'openid-1', 'auth.bindInvitation', { token })
  ).rejects.toMatchObject({
    code: 'INV_EXPIRED'
  });
});

test('并发绑定：同一 token 两人争抢，恰好一人成功', async () => {
  const token = newToken();
  // 只有被核验的申请人 openid 可绑定，另一身份即使并发也失败（R04）。
  const store = buildStore('m1', token, { targetOpenid: 'openid-a' });

  const results = await Promise.allSettled([
    runAction(actions, store, 'openid-a', 'auth.bindInvitation', { token }),
    runAction(actions, store, 'openid-b', 'auth.bindInvitation', { token })
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  expect(fulfilled.length).toBe(1);

  const bindings = await store.find('wechatBindings', {
    memberId: 'm1',
    status: BINDING_STATUS.ACTIVE
  });
  expect(bindings.length).toBe(1);
});

test('同一 openid 已绑定后再绑他人被拒（INV_ALREADY_BOUND）', async () => {
  const token2 = newToken();
  const seed = new FakeStore({
    members: [
      {
        _id: 'm1',
        name: '张三',
        department: 'image',
        roles: [ROLES.IMAGE_STAFF],
        status: 'active'
      },
      { _id: 'm2', name: '李四', department: 'image', roles: [ROLES.IMAGE_STAFF], status: 'active' }
    ],
    invitations: [
      {
        _id: 'inv2',
        targetMemberId: 'm2',
        targetOpenid: 'openid-1',
        tokenHash: hashToken(token2),
        expiresAt: new Date(Date.now() + 3600 * 1000),
        verifiedAssertion: { verifiedBy: 'a1' },
        status: 'unused',
        issuedBy: 'a1'
      }
    ],
    wechatBindings: [
      { _id: 'b1', memberId: 'm1', openid: 'openid-1', status: 'active', boundAt: new Date() }
    ]
  });

  await expect(
    runAction(actions, seed, 'openid-1', 'auth.bindInvitation', { token: token2 })
  ).rejects.toMatchObject({
    code: 'INV_ALREADY_BOUND'
  });
});
