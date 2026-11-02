/**
 * 纯 action 分发器（无 wx-server-sdk 依赖，便于契约测试直接调用）。
 * 在进入业务 handler 前统一完成身份解析与 action 权限校验（NFR-001、宪章 IV）。
 */

const { BizError } = require('./errors');
const { resolveContext } = require('./auth');
const { canAccessAction } = require('./permission');
const { writeAudit } = require('./audit');

// 无需鉴权的 action。
const OPEN_ACTIONS = [
  'auth.login',
  'auth.bindInvitation',
  'auth.submitJoinApplication',
  'config.initFirstAdmin'
];

/** R13：拒绝路径也写审计；审计失败不改变原始拒绝结果。 */
async function writeDenied(store, action, ctx, reason) {
  try {
    await writeAudit(store, {
      actorId: ctx && ctx.memberId ? ctx.memberId : null,
      roleAtOp: (ctx && ctx.roles) || [],
      type: 'auth_denied',
      objectType: 'action',
      objectId: action,
      result: 'denied',
      reason: reason || 'AUTH_DENIED',
      after: { openidPresent: !!(ctx && ctx.openid) }
    });
  } catch (e) {
    // 审计写入失败不应把拒绝伪装成成功或改变错误码。
  }
}

async function runAction(actions, store, openid, action, payload) {
  const handler = actions[action];
  if (typeof handler !== 'function') throw new BizError('GEN_INVALID', 'unknown action: ' + action);

  let ctx = { openid: openid || null };
  if (OPEN_ACTIONS.indexOf(action) < 0) {
    try {
      ctx = await resolveContext(store, openid);
    } catch (e) {
      await writeDenied(store, action, ctx, e && e.code);
      throw e;
    }
    if (!canAccessAction(ctx.roles, action)) {
      await writeDenied(store, action, ctx, 'AUTH_DENIED');
      throw new BizError('AUTH_DENIED', 'forbidden');
    }
  }
  return handler(store, ctx, payload || {});
}

module.exports = { runAction, OPEN_ACTIONS };
