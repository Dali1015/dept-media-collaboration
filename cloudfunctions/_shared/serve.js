/**
 * 云函数生产入口包装：action 路由 + 真实 wx 环境 openid + 统一响应与异常处理。
 * （纯 action 分发见 dispatch.js，供测试无 wx-server-sdk 复用。）
 *
 * 参数契约（contracts/README.md）：`data: { action, ...payload }`，即业务参数与 action 同层。
 * 入口必须剥离 action 后再交给业务 handler，不能只读取 event.data（否则参数恒为空）。
 */

const { ok, err, BizError } = require('./errors');
const { runAction } = require('./dispatch');

/** 从 callFunction event 中提取业务参数：去掉路由字段 action，其余同层字段即 payload。 */
function extractPayload(event) {
  const payload = Object.assign({}, event || {});
  delete payload.action;
  return payload;
}

/**
 * 处理单个事件（依赖注入，便于贯通测试）。
 * store/openid 由调用方提供，测试可用 FakeStore 与固定 openid 直接驱动。
 */
async function handleEvent(actions, store, openid, event, functionName) {
  const action = (event && event.action) || '';
  try {
    const data = await runAction(actions, store, openid, action, extractPayload(event));
    return ok(data);
  } catch (e) {
    if (e instanceof BizError) return err(e.code, e.message);
    console.error(`[${functionName || 'cloudfunction'}] action=${action} error=${e && e.message}`);
    return err('GEN_INTERNAL', 'internal error');
  }
}

function makeMain(actions, functionName) {
  return async function main(event = {}) {
    let store;
    let openid;
    try {
      // 延迟加载 db：仅生产入口需要 wx-server-sdk，测试可直接使用 handleEvent。
      const { getCallerOpenid, makeStore, getDatabase } = require('./db');
      openid = getCallerOpenid();
      store = makeStore(getDatabase());
    } catch (e) {
      console.error(`[${functionName}] init error=${e && e.message}`);
      return err('GEN_INTERNAL', 'internal error');
    }
    return handleEvent(actions, store, openid, event, functionName);
  };
}

module.exports = { makeMain, handleEvent, extractPayload };
