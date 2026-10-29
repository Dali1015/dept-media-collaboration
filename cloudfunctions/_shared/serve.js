/**
 * 云函数生产入口包装：action 路由 + 真实 wx 环境 openid + 统一响应与异常处理。
 * （纯 action 分发见 dispatch.js，供测试无 wx-server-sdk 复用。）
 */

const { ok, err, BizError } = require('./errors');
const { runAction } = require('./dispatch');
const { getCallerOpenid, makeStore, getDatabase } = require('./db');

function makeMain(actions, functionName) {
  return async function main(event = {}) {
    const action = (event && event.action) || '';
    try {
      const openid = getCallerOpenid();
      const store = makeStore(getDatabase());
      const data = await runAction(actions, store, openid, action, (event && event.data) || {});
      return ok(data);
    } catch (e) {
      if (e instanceof BizError) return err(e.code, e.message);
      console.error(`[${functionName}] action=${action} error=${e && e.message}`);
      return err('GEN_INTERNAL', 'internal error');
    }
  };
}

module.exports = { makeMain };