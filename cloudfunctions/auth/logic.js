/**
 * auth 云函数业务逻辑：登录、一次性凭证发放/绑定/撤销/换绑（AUTH-002/003/007、CL-004、NFR-002）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const { hashToken, newToken } = require('./shared/token');
const { bindingId, invitationId, bindCodeId, joinApplicationId } = require('./shared/ids');
const { INVITATION_STATUS, BINDING_STATUS, MEMBER_STATUS } = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');
const { resolveContext } = require('./shared/auth');
const { toProfile } = require('./shared/profile');
const join = require('./join');

// 绑定码有效期：管理员须在此时间内完成线下核验与凭证发放（R04）。
const BIND_CODE_TTL_MS = 15 * 60 * 1000;

/** 未绑定身份返回短期绑定码；管理员凭码为「实际申请人」发放凭证，防止凭证转发冒领。 */
async function ensureBindCode(store, openid) {
  const id = bindCodeId(openid);
  const existing = await store.get('bindCodes', id);
  const now = Date.now();
  if (existing && existing.expiresAt && new Date(existing.expiresAt).getTime() > now) {
    return { bindCode: existing.code, bindCodeExpiresAt: existing.expiresAt };
  }
  const code = newToken().slice(0, 8).toUpperCase();
  const expiresAt = new Date(now + BIND_CODE_TTL_MS);
  await store.setDoc('bindCodes', id, { openid, code, expiresAt, createdAt: new Date() });
  return { bindCode: code, bindCodeExpiresAt: expiresAt };
}

const actions = {
  /** AUTH-003：返回当前微信身份的绑定状态；未绑定时下发短期绑定码（R04）。 */
  'auth.login': async (store, ctx) => {
    const openid = ctx.openid;
    if (!openid) return { bound: false };
    const bindings = await store.find('wechatBindings', { openid, status: BINDING_STATUS.ACTIVE });
    if (!bindings.length) {
      const code = await ensureBindCode(store, openid);
      return {
        bound: false,
        bindCode: code.bindCode,
        bindCodeExpiresAt: code.bindCodeExpiresAt,
        application: await join.ownApplication(store, openid)
      };
    }
    const member = await store.get('members', bindings[0].memberId);
    if (!member || member.status !== MEMBER_STATUS.ACTIVE) return { bound: false, disabled: true };
    const current = await resolveContext(store, openid);
    return Object.assign({ bound: true }, toProfile(current.member, current.roles));
  },

  'auth.profile': async (store, ctx) => toProfile(ctx.member, ctx.roles),

  /** AUTH-002：管理员发放一次性邀请凭证；token 仅返回给管理员一次（线下交付）。 */
  'auth.issueInvitation': async (store, ctx, args) => {
    const { targetMemberId, expiresAt, verifiedAssertion, applicantCode } = args || {};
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
    // R04：以申请人本人登录后获得的短期绑定码对应的 openid 为唯一合法绑定主体。
    if (!applicantCode) fail(CODES.INV_UNVERIFIED, 'applicantCode required');
    const bc = await store.findOne('bindCodes', {
      code: String(applicantCode).trim().toUpperCase()
    });
    if (!bc) fail(CODES.INV_UNVERIFIED, 'invalid applicant code');
    if (!bc.expiresAt || new Date(bc.expiresAt).getTime() <= Date.now()) {
      fail(CODES.INV_UNVERIFIED, 'applicant code expired');
    }
    const token = newToken();
    const tokenHash = hashToken(token);
    // 确定性文档 ID：绑定事务内可直接按 ID 读取，无需 where 查询（R02）。
    const invId = invitationId(tokenHash);
    await store.setDoc('invitations', invId, {
      targetMemberId,
      targetOpenid: bc.openid,
      tokenHash,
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
      objectId: invId,
      result: 'success',
      after: { targetMemberId, expiresAt }
    });
    // token 明文仅此一次返回，不入库、不入日志。
    return { invitationId: invId, token };
  },

  /** AUTH-003、CL-004、NFR-002：核验凭证并原子绑定（unused → used）。 */
  'auth.bindInvitation': async (store, ctx, args) => {
    const openid = ctx.openid;
    const token = args && args.token;
    if (!openid) fail(CODES.AUTH_NOT_BOUND, 'no openid');
    if (!token) fail(CODES.GEN_INVALID, 'token required');
    const tokenHash = hashToken(token);

    // 事务只支持 doc 操作：事务外定位文档（兼容历史随机 ID），关键校验在事务内按 ID 重做。
    const preview = await store.findOne('invitations', { tokenHash });
    const invDocId = preview ? preview._id : invitationId(tokenHash);
    const memberIdPreview = preview ? preview.targetMemberId : null;
    const memberBindings = memberIdPreview
      ? await store.find('wechatBindings', {
          memberId: memberIdPreview,
          status: BINDING_STATUS.ACTIVE
        })
      : [];
    const openidBindings = await store.find('wechatBindings', {
      openid,
      status: BINDING_STATUS.ACTIVE
    });

    try {
      return await store.runTransaction(async (t) => {
        const inv = await t.get('invitations', invDocId);
        if (!inv) fail(CODES.INV_UNVERIFIED, 'invalid invitation');
        const now = new Date();
        if (inv.status === INVITATION_STATUS.USED) fail(CODES.INV_USED, 'already used');
        if (inv.status === INVITATION_STATUS.REVOKED) fail(CODES.INV_REVOKED, 'revoked');
        if (
          inv.status === INVITATION_STATUS.EXPIRED ||
          (inv.expiresAt && new Date(inv.expiresAt).getTime() <= now.getTime())
        ) {
          fail(CODES.INV_EXPIRED, 'expired');
        }
        if (!inv.verifiedAssertion || !inv.verifiedAssertion.verifiedBy) {
          fail(CODES.INV_UNVERIFIED, 'not verified');
        }
        // R04：凭证只允许「发放时线下核验过的申请人微信身份」使用，转发给他人无效。
        if (!inv.targetOpenid) fail(CODES.INV_UNVERIFIED, 'applicant identity missing');
        if (inv.targetOpenid !== openid) fail(CODES.INV_UNVERIFIED, 'applicant identity mismatch');
        const memberId = inv.targetMemberId;
        const member = await t.get('members', memberId);
        if (!member) fail(CODES.GEN_INVALID, 'member missing');
        if (member.status !== MEMBER_STATUS.ACTIVE) fail(CODES.AUTH_DISABLED, 'member disabled');

        const activeBinding = await t.get('wechatBindings', bindingId(openid));
        if (activeBinding && activeBinding.status === BINDING_STATUS.ACTIVE) {
          fail(CODES.INV_ALREADY_BOUND, 'openid already bound');
        }

        for (const b of memberBindings) {
          const fresh = await t.get('wechatBindings', b._id);
          if (fresh && fresh.status === BINDING_STATUS.ACTIVE)
            fail(CODES.INV_ALREADY_BOUND, 'member already bound');
        }
        for (const b of openidBindings) {
          const fresh = await t.get('wechatBindings', b._id);
          if (fresh && fresh.status === BINDING_STATUS.ACTIVE)
            fail(CODES.INV_ALREADY_BOUND, 'openid already bound');
        }
        // 成员文档作为“同一成员只能有一个有效绑定”的互斥点（并发换绑/绑定串行化）。
        if (member.bindingOpenid && member.bindingOpenid !== openid) {
          fail(CODES.INV_ALREADY_BOUND, 'member already bound');
        }

        // 事务内 doc 更新：同一凭证文档的并发消耗由事务写冲突保证一次性。
        await t.update('invitations', invDocId, { status: INVITATION_STATUS.USED, usedAt: now });
        await t.setDoc('wechatBindings', bindingId(openid), {
          memberId,
          openid,
          status: BINDING_STATUS.ACTIVE,
          issuedInvitationId: invDocId,
          boundAt: now
        });
        await t.update('members', memberId, { bindingOpenid: openid });

        // CR-003：先申请、后使用旧凭证的成员同样移出待审队列。
        const applicationId = joinApplicationId(openid);
        const application = await t.get('joinApplications', applicationId);
        if (application && application.status === 'pending') {
          await t.update('joinApplications', applicationId, {
            status: 'approved',
            memberId,
            department: member.department,
            roles: member.roles,
            linkMode: 'existing',
            decidedAt: now,
            decidedBy: inv.issuedBy,
            reason: null
          });
          await writeAudit(t, {
            actorId: memberId,
            roleAtOp: member.roles || [],
            type: 'join_approve',
            objectType: 'joinApplication',
            objectId: applicationId,
            after: {
              memberId,
              version: application.version,
              via: 'invitation',
              approvedBy: inv.issuedBy
            }
          });
          await writeNotify(t, {
            eventId: 'join-approved:' + applicationId + ':' + application.version,
            recipients: [memberId],
            type: 'join_approved',
            summary: { result: 'approved' }
          });
        }

        await writeAudit(t, {
          actorId: memberId,
          roleAtOp: member.roles || [],
          type: 'wechat_bind',
          objectType: 'member',
          objectId: memberId,
          result: 'success',
          after: { invitationId: invDocId }
        });
        return { memberId };
      });
    } catch (e) {
      // R13：无效/已用/过期凭证的拒绝也留痕（不记录 token 明文）。
      try {
        await writeAudit(store, {
          actorId: null,
          roleAtOp: [],
          type: 'invitation_bind_denied',
          objectType: 'invitation',
          objectId: invDocId,
          result: 'denied',
          reason: (e && e.code) || 'GEN_INTERNAL'
        });
      } catch (auditErr) {
        // 审计失败不改变原始拒绝结果。
      }
      throw e;
    }
  },

  /** CL-004：撤销未使用凭证。 */
  'auth.revokeInvitation': async (store, ctx, args) => {
    const { invitationId, reason } = args || {};
    const inv = await store.get('invitations', invitationId);
    if (!inv) fail(CODES.GEN_INVALID, 'invitation not found');
    if (inv.status !== INVITATION_STATUS.UNUSED) fail(CODES.INV_USED, 'not unused');
    await store.update('invitations', invitationId, {
      status: INVITATION_STATUS.REVOKED,
      revokedAt: new Date()
    });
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
    // 调用者自身的 openid 由平台上下文 cloud.getWXContext() 取得（见 _shared/db.js getCallerOpenid），
    // 不经 code2session。本动作的新 openid 取自入参 args.openid（测试直接注入）。
    // 风险 R7（CR-004 记录，未改行为）：args.code 回退会被原样当作 openid 写入绑定，
    // 若调用方传入临时 code 将产生无效绑定；小程序端当前无调用方，行为修改须另行审批。
    const newOpenid = (args && args.openid) || (args && args.code);
    if (!memberId || !newOpenid) fail(CODES.GEN_INVALID, 'memberId and openid required');

    // 事务外查询：事务内只按 ID 重读与写入（R02）。
    const openidBindings = await store.find('wechatBindings', {
      openid: newOpenid,
      status: BINDING_STATUS.ACTIVE
    });
    const oldBindings = await store.find('wechatBindings', {
      memberId,
      status: BINDING_STATUS.ACTIVE
    });

    return store.runTransaction(async (t) => {
      const member = await t.get('members', memberId);
      if (!member) fail(CODES.GEN_INVALID, 'member not found');
      const activeBinding = await t.get('wechatBindings', bindingId(newOpenid));
      if (activeBinding && activeBinding.status === BINDING_STATUS.ACTIVE) {
        fail(CODES.INV_ALREADY_BOUND, 'openid already bound');
      }
      for (const b of openidBindings) {
        const fresh = await t.get('wechatBindings', b._id);
        if (fresh && fresh.status === BINDING_STATUS.ACTIVE)
          fail(CODES.INV_ALREADY_BOUND, 'openid already bound');
      }

      const now = new Date();
      for (const b of oldBindings) {
        const fresh = await t.get('wechatBindings', b._id);
        if (fresh && fresh.status === BINDING_STATUS.ACTIVE) {
          await t.update('wechatBindings', b._id, {
            status: BINDING_STATUS.REVOKED,
            revokedAt: now,
            revokeReason: reason || 'rebind'
          });
        }
      }
      await t.setDoc('wechatBindings', bindingId(newOpenid), {
        memberId,
        openid: newOpenid,
        status: BINDING_STATUS.ACTIVE,
        issuedInvitationId: null,
        boundAt: now
      });
      await t.update('members', memberId, { bindingOpenid: newOpenid });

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

module.exports = { actions: Object.assign(actions, join.actions) };
