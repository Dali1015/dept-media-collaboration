/**
 * 云能力唯一出口（统一解包 { ok, data, error }；006 T008，ENV-003/004/009/013）。
 * 前端只依赖稳定错误码 code 提示，不接触 openid（由云函数平台注入）。
 *
 * 006 环境锁定：
 * - 全项目只有本文件可以使用 wx.cloud.* / cloud.init（源码扫描测试强制）。
 * - 每次调用显式传入启动时锁定的目标环境（config.env），忽略调用方传入的任何 env/目标字段。
 * - Test/Production：首个业务调用前先完成 config.environmentInfo 纯元数据握手；
 *   字段必须恰为规格 5 项且与构建目标一致，不一致后本进程内持续拒绝，不自动切换环境、不调用 auth.login/profile；
 *   握手调用本身失败（网络超时/传输失败）返回 ENV_NETWORK_ERROR，不记为失败，下次调用重新握手（F3）。
 * - Development：离线，不初始化云能力；仅接受显式注入的离线适配器（测试/本地模拟），否则拒绝。
 */
const sessionState = require('../utils/session-state');
const config = require('../utils/config');

/** 正式环境错误码（contracts/environment.md §6，PM 于 11-03 决定；只增不改名）。 */
const ENV_ERROR = Object.freeze({
  CONFIG_INVALID: 'ENV_CONFIG_INVALID',
  TARGET_MISMATCH: 'ENV_TARGET_MISMATCH',
  // F3（PM 11-03 新增）：握手调用本身失败（超时/传输失败），可重试，不是校验失败。
  NETWORK_ERROR: 'ENV_NETWORK_ERROR'
});
const PROBE = { name: 'config', action: 'config.environmentInfo' };
const HANDSHAKE_FIELDS = [
  'profile',
  'actualEnvId',
  'buildTargetEnvId',
  'sourceVersion',
  'resourceInventoryHash'
];
const OFFLINE_KEY = '__DEPT_OFFLINE_CLOUD__';

let offlineAdapter = null;
let handshake = null;
let verified = null;
let failure = null;

function envError(code, message) {
  const err = new Error(message || '运行环境校验未通过');
  err.code = code;
  err.environment = true;
  return err;
}

function context() {
  return config.lockContext(typeof wx === 'undefined' ? null : wx);
}

/** 仅 Development 离线模式使用；Test/Production 永不读取。 */
function setOfflineAdapter(adapter) {
  offlineAdapter = adapter || null;
}

function getOfflineAdapter() {
  if (offlineAdapter) return offlineAdapter;
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  return (g && g[OFFLINE_KEY]) || null;
}

/** 启动初始化：锁定环境；仅 Test/Production 且配置有效时初始化云能力到显式目标。 */
function init() {
  const ctx = context();
  if (!ctx.ok) {
    failure = envError(ENV_ERROR.CONFIG_INVALID);
    return ctx;
  }
  if (ctx.offline) return ctx;
  if (typeof wx === 'undefined' || !wx.cloud) {
    console.error('当前基础库版本过低，请使用 2.2.3 及以上基础库以使用云能力');
    failure = envError(ENV_ERROR.CONFIG_INVALID);
    return ctx;
  }
  wx.cloud.init({ env: ctx.targetEnvId, traceUser: true });
  return ctx;
}

function rawCall(ctx, name, data) {
  if (ctx.offline) {
    const adapter = getOfflineAdapter();
    if (!adapter || typeof adapter.callFunction !== 'function') {
      return Promise.reject(envError(ENV_ERROR.CONFIG_INVALID, '开发环境离线：未注入模拟适配器'));
    }
    return Promise.resolve(adapter.callFunction({ name, data }));
  }
  return wx.cloud.callFunction({ name, data, config: { env: ctx.targetEnvId } });
}

/** 校验握手返回：只允许规格 5 个字段，多出/缺少/不一致一律拒绝。 */
function verifyHandshake(ctx, res) {
  const r = res && res.result;
  if (!r || !r.ok || !r.data || typeof r.data !== 'object') return false;
  const keys = Object.keys(r.data).sort();
  if (keys.join(',') !== HANDSHAKE_FIELDS.slice().sort().join(',')) return false;
  const d = r.data;
  return (
    d.profile === ctx.profile &&
    d.actualEnvId === ctx.targetEnvId &&
    d.buildTargetEnvId === ctx.targetEnvId &&
    d.sourceVersion === ctx.sourceVersion &&
    d.resourceInventoryHash === ctx.resourceInventoryHash
  );
}

function ensureEnvironment() {
  const ctx = context();
  if (failure) return Promise.reject(failure);
  if (!ctx.ok) {
    failure = envError(ENV_ERROR.CONFIG_INVALID);
    return Promise.reject(failure);
  }
  if (ctx.offline) return Promise.resolve(ctx);
  if (!handshake) {
    handshake = rawCall(ctx, PROBE.name, { action: PROBE.action }).then(
      (res) => {
        if (verifyHandshake(ctx, res)) {
          verified = ctx;
          return ctx;
        }
        failure = envError(ENV_ERROR.TARGET_MISMATCH);
        throw failure;
      },
      () => {
        // 未拿到握手结果：不记为校验失败，清空本次握手以便重试（F3，PM 11-03）。
        handshake = null;
        const err = envError(ENV_ERROR.NETWORK_ERROR, '网络异常，请检查网络后重试');
        err.retryable = true;
        throw err;
      }
    );
  }
  return handshake;
}

function unwrap(res) {
  const r = res && res.result;
  if (r && r.ok) return r.data;
  const code = (r && r.error && r.error.code) || 'GEN_INTERNAL';
  const message = (r && r.error && r.error.message) || '调用失败';
  const err = new Error(message);
  err.code = code;
  throw err;
}

/** 已离线就绪或握手已通过时同步返回上下文，保持原有调用时序；否则返回 null。 */
function readyContext() {
  if (failure) return null;
  const ctx = context();
  if (ctx.ok && ctx.offline) return ctx;
  return verified === ctx ? ctx : null;
}

function callFunction(name, action, data) {
  const ready = readyContext();
  if (ready) return invoke(ready, name, action, data);
  return ensureEnvironment().then((ctx) => invoke(ctx, name, action, data));
}

async function invoke(ctx, name, action, data) {
  const identity = sessionState.identityKey(sessionState.state().profile);
  try {
    const res = await rawCall(ctx, name, Object.assign({ action }, data || {}));
    return unwrap(res);
  } catch (error) {
    // 已切换身份时，不用旧请求的失败清除新会话。
    if (identity !== sessionState.identityKey(sessionState.state().profile)) throw error;
    if (
      ['AUTH_NOT_BOUND', 'AUTH_DISABLED'].includes(error.code) ||
      (action === 'auth.profile' && error.code === 'AUTH_DENIED')
    ) {
      if (sessionState.invalidate()) wx.reLaunch({ url: '/pages/login/login' });
    } else if (error.code === 'AUTH_DENIED') {
      sessionState.markStale();
    }
    throw error;
  }
}

/** 上传文件到锁定环境的云存储；返回 fileID。 */
async function uploadFile(cloudPath, filePath) {
  const ctx = await ensureEnvironment();
  if (ctx.offline) {
    const adapter = getOfflineAdapter();
    if (!adapter || typeof adapter.uploadFile !== 'function') {
      throw envError(ENV_ERROR.CONFIG_INVALID, '开发环境离线：未注入模拟适配器');
    }
    const res = await adapter.uploadFile({ cloudPath, filePath });
    return res && res.fileID;
  }
  const res = await wx.cloud.uploadFile({ cloudPath, filePath, config: { env: ctx.targetEnvId } });
  return res && res.fileID;
}

module.exports = {
  callFunction,
  uploadFile,
  init,
  ensureEnvironment,
  setOfflineAdapter,
  ENV_ERROR,
  HANDSHAKE_FIELDS,
  OFFLINE_KEY
};
