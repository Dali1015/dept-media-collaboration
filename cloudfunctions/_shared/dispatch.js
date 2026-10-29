/**
 * 纯 action 分发器（无 wx-server-sdk 依赖，便于契约测试直接调用）。
 * 在进入业务 handler 前统一完成身份解析与 action 权限校验（NFR-001、宪章 IV）。
 */

const { BizError } = require('./errors');
const { resolveContext } = require('./auth');
const { canAccessAction } = require('./permission');

// 无需鉴权的 action。
const OPEN_ACTIONS = ['auth.login', 'auth.bindInvitation', 'config.initFirstAdmin'];

async function runAction(actions, store, openid, action, payload) {
  const handler = actions[action];
  if (typeof handler !== 'function') throw new BizError('GEN_INVALID', 'unknown action: ' + action);

  let ctx = { openid: openid || null };
  if (OPEN_ACTIONS.indexOf(action) < 0) {
    ctx = await resolveContext(store, openid);
    if (!canAccessAction(ctx.roles, action)) throw new BizError('AUTH_DENIED', 'forbidden');
  }
  return handler(store, ctx, payload || {});
}

module.exports = { runAction, OPEN_ACTIONS };