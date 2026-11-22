/**
 * 云函数生产入口包装：action 路由 + 真实 wx 环境 openid + 统一响应与异常处理。
 * （纯 action 分发见 dispatch.js，供测试无 wx-server-sdk 复用。）
 *
 * 参数契约（contracts/README.md）：`data: { action, ...payload }`，即业务参数与 action 同层。
 * 入口必须剥离 action 后再交给业务 handler，不能只读取 event.data（否则参数恒为空）。
 */

const { ok, err, BizError } = require('./errors');
const { runAction } = require('./dispatch');
const { loadBuildTarget, matchesActual, probeInputAllowed, ENV_ERRORS } = require('./envGuard');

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

/**
 * 生产入口（006 T009）：每次请求先核验构建目标与请求内实际 ENV，一致后才创建业务 store、
 * 解析调用方与进入原鉴权分发；不一致时直接返回环境错误，业务 store / 成员解析 / 审计调用为零。
 * options.probes：仅在环境核验后、无需 store 即可返回的白名单纯元数据 action（config.environmentInfo）；
 *   探针入参只允许 action（及仅忽略的 userInfo、tcbContext），多余输入拒绝。
 * options.loadBuildTarget：测试注入构建目标读取器；生产读取产物内 shared/build-target.json。
 */
function makeMain(actions, functionName, options) {
  const opts = options || {};
  const probes = opts.probes || {};
  return async function main(event = {}) {
    const target = loadBuildTarget(opts.loadBuildTarget);
    if (!target) return err(ENV_ERRORS.CONFIG_INVALID, 'environment not configured');
    let db;
    let actualEnv;
    try {
      // 延迟加载 db：仅生产入口需要 wx-server-sdk，测试可直接使用 handleEvent。
      db = require('./db');
      actualEnv = db.getRequestEnv();
    } catch (e) {
      console.error(`[${functionName}] init error=${e && e.message}`);
      return err('GEN_INTERNAL', 'internal error');
    }
    if (!matchesActual(target, actualEnv)) {
      console.error(`[${functionName}] environment mismatch`);
      return err(ENV_ERRORS.TARGET_MISMATCH, 'environment mismatch');
    }
    const action = (event && event.action) || '';
    if (Object.prototype.hasOwnProperty.call(probes, action)) {
      // 探针不接受任何业务/目标参数：多余输入直接拒绝，不返回元数据（PM 11-03 决定）。
      if (!probeInputAllowed(event))
        return err(ENV_ERRORS.CONFIG_INVALID, 'unexpected probe input');
      return ok(probes[action](target, actualEnv.trim()));
    }
    let store;
    let openid;
    try {
      openid = db.getCallerOpenid();
      store = db.makeStore(db.getDatabase());
    } catch (e) {
      console.error(`[${functionName}] init error=${e && e.message}`);
      return err('GEN_INTERNAL', 'internal error');
    }
    return handleEvent(actions, store, openid, event, functionName);
  };
}

module.exports = { makeMain, handleEvent, extractPayload };
