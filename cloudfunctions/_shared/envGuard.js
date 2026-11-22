/**
 * 云函数请求内环境核验（006 T009；ENV-005/013/018，contracts/environment.md §1）。
 *
 * - 构建期望只来自产物内 shared/build-target.json（由 scripts/build-environment.js 写入）；
 *   源码树中不存在该文件，缺失/无效即拒绝（失败关闭）。
 * - 实际环境只取每次请求内 getWXContext().ENV；不接受 event.env、openid、客户端标签。
 * - 空、local、未知或与构建目标不符时拒绝，发生在业务 store、成员解析、审计与存储之前。
 * 本模块不加载 wx-server-sdk，由 serve.js 传入实际值。
 */

const PROFILES = ['test', 'production'];
const PLACEHOLDER_RE =
  /[<>{}]|placeholder|example|changeme|replace[-_ ]?me|todo|tbd|your[-_ ]|xxx|touristappid|^0+$/i;
/** 平台本地/未知运行环境标识，一律视为非真实云环境。 */
const NON_CLOUD_ENVS = ['local', 'unknown', 'undefined', 'null'];

/** 正式环境错误码（contracts/environment.md §6，PM 于 11-03 决定；只增不改名）。 */
const ENV_ERRORS = Object.freeze({
  CONFIG_INVALID: 'ENV_CONFIG_INVALID',
  TARGET_MISMATCH: 'ENV_TARGET_MISMATCH'
});

function isPlaceholder(value) {
  if (typeof value !== 'string') return true;
  const v = value.trim();
  return !v || PLACEHOLDER_RE.test(v);
}

function defaultLoader() {
  return require('./build-target.json');
}

/** 读取并校验构建目标；任何异常或无效值返回 null。 */
function loadBuildTarget(loader) {
  let target;
  try {
    target = (loader || defaultLoader)();
  } catch (e) {
    return null;
  }
  if (!target || typeof target !== 'object') return null;
  if (PROFILES.indexOf(target.profile) < 0) return null;
  for (const key of ['targetEnvId', 'sourceVersion', 'resourceInventoryHash']) {
    if (isPlaceholder(target[key])) return null;
  }
  if (NON_CLOUD_ENVS.indexOf(target.targetEnvId.trim().toLowerCase()) >= 0) return null;
  return Object.freeze({
    profile: target.profile,
    targetEnvId: target.targetEnvId.trim(),
    sourceVersion: target.sourceVersion,
    resourceInventoryHash: target.resourceInventoryHash
  });
}

/** 比较请求内实际 ENV 与构建目标。 */
function matchesActual(target, actualEnv) {
  if (!target || typeof actualEnv !== 'string') return false;
  const actual = actualEnv.trim();
  if (!actual || NON_CLOUD_ENVS.indexOf(actual.toLowerCase()) >= 0) return false;
  return actual === target.targetEnvId;
}

/** config.environmentInfo 纯元数据：恰为规格列出的 5 个字段。 */
function environmentInfo(target, actualEnv) {
  return {
    profile: target.profile,
    actualEnvId: actualEnv,
    buildTargetEnvId: target.targetEnvId,
    sourceVersion: target.sourceVersion,
    resourceInventoryHash: target.resourceInventoryHash
  };
}

/**
 * 探针入参白名单：只允许 action，以及调用链附带的 userInfo、tcbContext。
 * 两个上下文字段仅忽略，不信任、不解析、不回显；环境和身份仍从服务端 SDK 获取。
 * 2026-11-22 实测 tcbContext 出现于仅传 action 的调用，见契约 §7。
 */
const PROBE_INPUT_KEYS = Object.freeze(['action', 'userInfo', 'tcbContext']);

function probeInputAllowed(event) {
  return Object.keys(event || {}).every((k) => PROBE_INPUT_KEYS.indexOf(k) >= 0);
}

module.exports = {
  loadBuildTarget,
  matchesActual,
  environmentInfo,
  probeInputAllowed,
  isPlaceholder,
  ENV_ERRORS
};
