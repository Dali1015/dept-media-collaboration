/**
 * auth 云函数业务逻辑：登录、一次性凭证发放/绑定/撤销/换绑（AUTH-002/003/007、CL-004、NFR-002）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const { hashToken, newToken } = require('./shared/token');
const {
  INVITATION_STATUS,
  BINDING_STATUS,
  MEMBER_STATUS
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');

const actions = {
  /** AUTH-003：返回当前微信身份的绑定状态（callFunction 已提供可信 openid）。 */
  'auth.login': async (store, ctx) => {
    const openid = ctx.openid;
    if (!openid) return { bound: false };
    const bindings = await store.find('wechatBindings', { openid, status: BINDING_STATUS.ACTIVE });
    if (!bindings.length) return { bound: false };
    const member = await store.get('members', bindings[0].memberId);
    if (!member || member.status !== MEMBER_STATUS.ACTIVE) return { bound: false };
    return { bound: true, memberId: member._id };
  },

  /** AUTH-002：管理员发放一次性邀请凭证；token 仅返回给管理员一次（线下交付）。 */
  'auth.issueInvitation': async (store, ctx, args) => {
    const { targetMemberId, expiresAt, verifiedAssertion } = args || {};
    if (!targetMemberId) fail(CODES.GEN_INVALID, 'targetMemberId required');
    const expires = new Date(expiresAt);
    const member = await store.get('members', targetMemberId);
    if (!member) fail(CODES.GEN_INVALID, 'member not found');
    if (!expiresAt || isNaN(expires.getTime()) || expires.getTime() <= Date.now()) {
      fail(CODES.GEN_INVALID, 'valid future expiresAt required');
    }
    if (!verifiedAssertion || !verifiedAssertion.verifiedBy) {
      fail(CODES.INV_UNVERIFIED, 'verifiedAssertion required');
    }
    const token = newToken();
    const inv = await store.insert('invitations', {
      targetMemberId,
      tokenHash: hashToken(token),
      expiresAt: expires,
      verifiedAssertion,
      status: INVITATION_STATUS.UNUSED,
      issuedBy: ctx.memberId,
      issuedAt: new Date()
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'invitation_issue',
      objectType: 'invitation',
      objectId: inv._id,
      result: 'success',
      after: { targetMemberId, expiresAt }
    });
    // token 明文仅此一次返回，不入库、不入日志。
    return { invitationId: inv._id, token };
  },

  /** AUTH-003、CL-004、NFR-002：核验凭证并原子绑定（unused → used）。 */
  'auth.bindInvitation': async (store, ctx, args) => {
    const openid = ctx.openid;
    const token = args && args.token;
    if (!openid) fail(CODES.AUTH_NOT_BOUND, 'no openid');
    if (!token) fail(CODES.GEN_INVALID, 'token required');
    const tokenHash = hashToken(token);

    return store.runTransaction(async (t) => {
      const inv = await t.findOne('invitations', { tokenHash });
      if (!inv) fail(CODES.INV_UNVERIFIED, 'invalid invitation');
      const now = new Date();
      if (inv.status === INVITATION_STATUS.USED) fail(CODES.INV_USED, 'already used');
      if (inv.status === INVITATION_STATUS.REVOKED) fail(CODES.INV_REVOKED, 'revoked');
      if (inv.status === INVITATION_STATUS.EXPIRED || (inv.expiresAt && new Date(inv.expiresAt).getTime() <= now.getTime())) {
        fail(CODES.INV_EXPIRED, 'expired');
      }
      if (!inv.verifiedAssertion || !inv.verifiedAssertion.verifiedBy) {
        fail(CODES.INV_UNVERIFIED, 'not verified');
      }
      const memberId = inv.targetMemberId;
      const member = await t.get('members', memberId);
      if (!member) fail(CODES.GEN_INVALID, 'member missing');
      if (member.status !== MEMBER_STATUS.ACTIVE) fail(CODES.AUTH_DISABLED, 'member disabled');

      const boundMember = await t.find('wechatBindings', { memberId, status: BINDING_STATUS.ACTIVE });
      if (boundMember.length) fail(CODES.INV_ALREADY_BOUND, 'member already bound');
      const boundOpenid = await t.find('wechatBindings', { openid, status: BINDING_STATUS.ACTIVE });
      if (boundOpenid.length) fail(CODES.INV_ALREADY_BOUND, 'openid already bound');

      // 原子消耗凭证：仅当仍为 unused 才可绑定（并发安全）。
      const updated = await t.updateWhere(
        'invitations',
        { _id: inv._id, status: INVITATION_STATUS.UNUSED },
        { status: INVITATION_STATUS.USED, usedAt: now }
      );
      if (updated === 0) fail(CODES.INV_USED, 'already used');

      await t.insert('wechatBindings', {
        memberId,
        openid,
        status: BINDING_STATUS.ACTIVE,
        issuedInvitationId: inv._id,
        boundAt: now
      });
      await writeAudit(t, {
        actorId: memberId,
        roleAtOp: member.roles || [],
        type: 'wechat_bind',
        objectType: 'member',
        objectId: memberId,
        result: 'success',
        after: { invitationId: inv._id }
      });
      return { memberId };
    });
  },

  /** CL-004：撤销未使用凭证。 */
  'auth.revokeInvitation': async (store, ctx, args) => {
    const { invitationId, reason } = args || {};
    const inv = await store.get('invitations', invitationId);
    if (!inv) fail(CODES.GEN_INVALID, 'invitation not found');
    if (inv.status !== INVITATION_STATUS.UNUSED) fail(CODES.INV_USED, 'not unused');
    await store.update('invitations', invitationId, { status: INVITATION_STATUS.REVOKED, revokedAt: new Date() });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'invitation_revoke',
      objectType: 'invitation',
      objectId: invitationId,
      result: 'success',
      reason: reason || null
    });
    return {};
  },

  /** CL-004、AUTH-007：管理员受控换绑，旧绑定即时失效。 */
  'auth.rebind': async (store, ctx, args) => {
    const { memberId, reason } = args || {};
    // 生产上 code 经 code2session 换 openid 后以 openid 传入；测试直接注入 openid。
    const newOpenid = (args && args.openid) || (args && args.code);
    if (!memberId || !newOpenid) fail(CODES.GEN_INVALID, 'memberId and openid required');
    return store.runTransaction(async (t) => {
      const member = await t.get('members', memberId);
      if (!member) fail(CODES.GEN_INVALID, 'member not found');
      const boundOpenid = await t.find('wechatBindings', { openid: newOpenid, status: BINDING_STATUS.ACTIVE });
      if (boundOpenid.length) fail(CODES.INV_ALREADY_BOUND, 'openid already bound');

      const oldBindings = await t.find('wechatBindings', { memberId, status: BINDING_STATUS.ACTIVE });
      for (const b of oldBindings) {
        await t.update('wechatBindings', b._id, {
          status: BINDING_STATUS.REVOKED,
          revokedAt: new Date(),
          revokeReason: reason || 'rebind'
        });
      }
      await t.insert('wechatBindings', {
        memberId,
        openid: newOpenid,
        status: BINDING_STATUS.ACTIVE,
        issuedInvitationId: null,
        boundAt: new Date()
      });
      await writeAudit(t, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'wechat_rebind',
        objectType: 'member',
        objectId: memberId,
        result: 'success',
        before: { oldBindingCount: oldBindings.length },
        after: { bound: true },
        reason: reason || null
      });
      return {};
    });
  }
};

module.exports = { actions };