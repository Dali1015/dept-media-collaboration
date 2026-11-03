/**
 * 运行环境策略（006 T007；ENV-001/002/003/004/013，ADR-009）。
 *
 * - 目标只来自构建产物内的 build-target.js，启动时锁定一次并冻结；
 *   不读取页面参数、二维码、缓存或调用方传入的 env。
 * - development：离线，不初始化云能力；只有测试/本地注入的离线适配器可用；trial/release 通道拒绝。
 * - test：仅 develop/trial 通道；production：正式版/体验版/开发版均接受（ADR-009，Nywa 11-03 决定简化：
 *   不建 Test，真机自测只能在 Production 用开发版/体验版）；读取不到通道时仍拒绝。
 * - 缺失、占位、无效配置或通道不符一律拒绝（失败关闭），不回退到开发者工具默认环境。
 */
const BUILD = require('./build-target');

const PROFILES = ['development', 'test', 'production'];
const CHANNELS = { test: ['develop', 'trial'], production: ['release', 'trial', 'develop'] };
/** Development 产物不得出现在体验版/正式版；读取不到通道（模拟器/测试）时仍只能离线。 */
const DEVELOPMENT_FORBIDDEN_CHANNELS = ['trial', 'release'];
const PLACEHOLDER_RE =
  /[<>{}]|placeholder|example|changeme|replace[-_ ]?me|todo|tbd|your[-_ ]|xxx|touristappid|^0+$/i;

/** 平台本地/未知运行环境标识，与云函数 envGuard 一致视为无效目标（缺陷 D3）。 */
const NON_CLOUD_ENVS = ['local', 'unknown', 'undefined', 'null'];

let locked = null;

function isPlaceholder(value) {
  if (typeof value !== 'string') return true;
  const v = value.trim();
  return !v || PLACEHOLDER_RE.test(v);
}

function readEnvVersion(wxApi) {
  try {
    const info = wxApi && wxApi.getAccountInfoSync && wxApi.getAccountInfoSync();
    return (info && info.miniProgram && info.miniProgram.envVersion) || '';
  } catch (e) {
    return '';
  }
}

/** 纯函数：由构建目标与运行通道得出环境上下文；失败时 ok=false（不含任何环境值以外的敏感信息）。 */
function resolveRuntime(build, envVersion) {
  const b = build || {};
  const profile = b.profile;
  const base = { profile: profile || '', envVersion: envVersion || '', targetEnvId: '' };
  if (PROFILES.indexOf(profile) < 0) return Object.assign(base, { ok: false, reason: 'profile' });
  if (profile === 'development') {
    if (b.targetEnvId) return Object.assign(base, { ok: false, reason: 'development-target' });
    if (DEVELOPMENT_FORBIDDEN_CHANNELS.indexOf(envVersion) >= 0) {
      return Object.assign(base, { ok: false, reason: 'channel' });
    }
    return Object.assign(base, { ok: true, offline: true });
  }
  if (
    isPlaceholder(b.targetEnvId) ||
    NON_CLOUD_ENVS.indexOf(b.targetEnvId.trim().toLowerCase()) >= 0
  ) {
    return Object.assign(base, { ok: false, reason: 'target' });
  }
  if (isPlaceholder(b.sourceVersion) || isPlaceholder(b.resourceInventoryHash)) {
    return Object.assign(base, { ok: false, reason: 'build-metadata' });
  }
  if (CHANNELS[profile].indexOf(envVersion) < 0) {
    return Object.assign(base, { ok: false, reason: 'channel' });
  }
  return Object.assign(base, {
    ok: true,
    offline: false,
    targetEnvId: b.targetEnvId.trim(),
    sourceVersion: b.sourceVersion,
    resourceInventoryHash: b.resourceInventoryHash
  });
}

/** 启动时锁定一次；之后任何调用都返回同一冻结对象。 */
function lockContext(wxApi) {
  if (!locked) locked = Object.freeze(resolveRuntime(BUILD, readEnvVersion(wxApi)));
  return locked;
}

function getContext() {
  return locked;
}

module.exports = { lockContext, getContext, resolveRuntime, isPlaceholder, CHANNELS };
