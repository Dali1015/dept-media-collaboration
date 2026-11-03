/**
 * 006 环境共享校验（T005；ENV-002/004/007/012、data-model EnvironmentRegistry）。
 * 纯本地逻辑：不加载 wx-server-sdk / CloudBase 管理端 / CLI，不读取凭据。
 * 所有拒绝都在构造任何真实客户端或子进程之前发生（基础验收）。
 *
 * 错误码为 contracts/environment.md §6 的正式项目错误码（PM 于 11-03 决定，只增不改名），
 * 调用方与测试不应依赖具体字符串，只依赖 EnvPolicyError 类型与“拒绝发生在云调用之前”。
 */
const fs = require('fs');
const crypto = require('crypto');

/** 固定 13 个云函数（plan §3）；_shared 不是第 14 个函数。 */
const FUNCTION_NAMES = Object.freeze([
  'activity',
  'audit',
  'auth',
  'claim',
  'close',
  'config',
  'delivery',
  'guidance',
  'member',
  'notify',
  'stat',
  'supplement',
  'task'
]);

const PROFILES = Object.freeze(['development', 'test', 'production']);
const CLOUD_PROFILES = Object.freeze(['test', 'production']);
const VERIFICATION_STATES = Object.freeze(['pending', 'verified', 'blocked']);
/** 运行通道（ADR-009；Nywa 11-03 决定简化：Production 接受正式版/体验版/开发版）。不接受其他组合。 */
const DEFAULT_CHANNELS = Object.freeze({
  test: Object.freeze(['develop', 'trial']),
  production: Object.freeze(['release', 'trial', 'develop'])
});

/** 正式环境错误码（PM 于 11-03 决定；只增不改名）。 */
const ENV_CODES = Object.freeze({
  CONFIG_INVALID: 'ENV_CONFIG_INVALID',
  TARGET_MISMATCH: 'ENV_TARGET_MISMATCH',
  NOT_VERIFIED: 'ENV_NOT_VERIFIED',
  APPROVAL_REQUIRED: 'ENV_APPROVAL_REQUIRED',
  SCHEMA_CONFLICT: 'ENV_SCHEMA_CONFLICT'
});

class EnvPolicyError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'EnvPolicyError';
    this.code = code;
    this.details = details || [];
  }
}

function reject(code, message, details) {
  throw new EnvPolicyError(code, message, details);
}

// 占位判定（PM 11-03 口径）：空值/空白/undefined、模板字样（your-env-id、xxx、TODO 等）一律视为占位。
const PLACEHOLDER_RE =
  /[<>{}]|placeholder|example|changeme|replace[-_ ]?me|todo|tbd|your[-_ ]|xxx|touristappid|^0+$/i;
/** 平台本地/未知运行环境标识（与 _shared/envGuard.js、miniprogram/utils/config.js 一致，缺陷 D3）。 */
const NON_CLOUD_VALUES = Object.freeze(['local', 'unknown', 'undefined', 'null']);
const SECRET_KEY_RE = /secret|password|passwd|token|private[-_]?key|api[-_]?key|access[-_]?key/i;

function isPlaceholder(value) {
  return (
    typeof value !== 'string' ||
    PLACEHOLDER_RE.test(value) ||
    NON_CLOUD_VALUES.indexOf(value.trim().toLowerCase()) >= 0
  );
}

/** 非空、无首尾空白、非占位的字符串。 */
function isConcrete(value) {
  return (
    typeof value === 'string' && value.length > 0 && value.trim() === value && !isPlaceholder(value)
  );
}

/** 递归查找疑似秘密字段名（登记、清单、批次文件都不得包含秘密）。 */
function findSecretKeys(obj, prefix, out) {
  const acc = out || [];
  if (obj && typeof obj === 'object') {
    for (const key of Object.keys(obj)) {
      const p = prefix ? prefix + '.' + key : key;
      if (SECRET_KEY_RE.test(key)) acc.push(p);
      findSecretKeys(obj[key], p, acc);
    }
  }
  return acc;
}

function sameList(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * 校验环境登记（EnvironmentRegistry）。任何问题都失败关闭，返回冻结副本。
 * 不推测默认值：缺字段即拒绝。
 */
function validateRegistry(registry) {
  const problems = [];
  if (!registry || typeof registry !== 'object') {
    reject(ENV_CODES.CONFIG_INVALID, 'environment registry missing');
  }
  if (registry.schemaVersion !== 1) problems.push('schemaVersion must be 1');
  const secretKeys = findSecretKeys(registry);
  if (secretKeys.length) problems.push('secret-like fields not allowed: ' + secretKeys.join(','));
  const profiles = registry.profiles;
  if (!profiles || typeof profiles !== 'object') {
    problems.push('profiles missing');
  } else {
    // PM 11-03 授权：允许只登记 Production（不建 Test）；Test 若登记则按同样规则完整校验。
    const keys = Object.keys(profiles);
    if (
      !profiles.development ||
      !profiles.production ||
      keys.some((k) => PROFILES.indexOf(k) < 0)
    ) {
      problems.push('profiles must be development/production (+ optional test)');
    }
    const dev = profiles.development || {};
    if (dev.cloudEnvId !== undefined && dev.cloudEnvId !== '') {
      problems.push('development.cloudEnvId must be empty');
    }
    for (const name of CLOUD_PROFILES) {
      const p = profiles[name];
      if (name === 'test' && p === undefined) continue; // Test 可不登记
      if (!p || typeof p !== 'object') {
        problems.push(name + ' missing');
        continue;
      }
      if (!isConcrete(p.cloudEnvId)) problems.push(name + '.cloudEnvId missing or placeholder');
      if (!isConcrete(p.appId)) problems.push(name + '.appId missing or placeholder');
      if (!isConcrete(p.region)) problems.push(name + '.region missing or placeholder');
      if (
        !Array.isArray(p.storageResourceIds) ||
        !p.storageResourceIds.length ||
        !p.storageResourceIds.every(isConcrete)
      ) {
        problems.push(name + '.storageResourceIds missing or placeholder');
      }
      if (!isConcrete(p.ownershipEvidence)) problems.push(name + '.ownershipEvidence missing');
      if (VERIFICATION_STATES.indexOf(p.verificationState) < 0) {
        problems.push(name + '.verificationState invalid');
      }
      if (
        p.allowedChannels !== undefined &&
        !(
          Array.isArray(p.allowedChannels) &&
          sameList(p.allowedChannels.slice().sort(), DEFAULT_CHANNELS[name].slice().sort())
        )
      ) {
        problems.push(name + '.allowedChannels differs from approved default (TV-07)');
      }
      if (
        p.credentialReference !== undefined &&
        !/^[A-Za-z0-9_.:/-]{1,64}$/.test(p.credentialReference)
      ) {
        problems.push(name + '.credentialReference must be a reference name, not a value');
      }
    }
    // 仅在两者都登记时比较隔离；未登记 Test 时不要求其存在。
    const t = profiles.test || {};
    const pr = profiles.production || {};
    if (t.cloudEnvId && pr.cloudEnvId && t.cloudEnvId === pr.cloudEnvId) {
      problems.push('test and production cloudEnvId must differ');
    }
    const ts = Array.isArray(t.storageResourceIds) ? t.storageResourceIds : [];
    const ps = Array.isArray(pr.storageResourceIds) ? pr.storageResourceIds : [];
    if (ts.some((s) => ps.indexOf(s) >= 0)) {
      problems.push('test and production storage resources must not overlap');
    }
  }
  if (problems.length) reject(ENV_CODES.CONFIG_INVALID, 'environment registry invalid', problems);
  return deepFreeze(JSON.parse(JSON.stringify(registry)));
}

function deepFreeze(o) {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

/** 读取本地登记文件；缺失或无法解析即拒绝，绝不回落默认环境。 */
function loadRegistry(file) {
  if (!file) reject(ENV_CODES.CONFIG_INVALID, 'registry path required');
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    reject(ENV_CODES.CONFIG_INVALID, 'registry file not readable');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    reject(ENV_CODES.CONFIG_INVALID, 'registry file is not valid JSON');
  }
  return validateRegistry(parsed);
}

/**
 * 解析云操作目标：profile 与 targetEnvId 都必须显式给出且与登记精确一致；
 * 不接受 development、未知 profile、pending/blocked 登记或另一环境的 ID。
 */
function resolveTarget(registry, profile, targetEnvId, opts) {
  const reg = validateRegistry(registry);
  if (CLOUD_PROFILES.indexOf(profile) < 0) {
    reject(ENV_CODES.CONFIG_INVALID, 'explicit test/production profile required');
  }
  if (!targetEnvId) reject(ENV_CODES.TARGET_MISMATCH, 'explicit target env id required');
  const entry = reg.profiles[profile];
  if (!entry) reject(ENV_CODES.CONFIG_INVALID, profile + ' profile not registered');
  const other = reg.profiles[profile === 'test' ? 'production' : 'test'];
  if (other && targetEnvId === other.cloudEnvId) {
    reject(ENV_CODES.TARGET_MISMATCH, 'target belongs to another profile');
  }
  if (targetEnvId !== entry.cloudEnvId) reject(ENV_CODES.TARGET_MISMATCH, 'target not registered');
  const requireVerified = !opts || opts.requireVerified !== false;
  if (requireVerified && entry.verificationState !== 'verified') {
    reject(ENV_CODES.NOT_VERIFIED, profile + ' registry entry not verified');
  }
  return { profile, entry, registry: reg };
}

/** 运行通道：Test 只 develop/trial；Production 接受 release/trial/develop（ADR-009，Nywa 11-03 简化）。 */
function assertChannel(profile, envVersion) {
  const allowed = DEFAULT_CHANNELS[profile];
  if (!allowed || allowed.indexOf(envVersion) < 0) {
    reject(ENV_CODES.CONFIG_INVALID, 'channel ' + envVersion + ' not allowed for ' + profile);
  }
}

/**
 * 身份范围声明（ENV-007）：执行身份只能声明其自身环境。
 * 本地校验不替代平台 IAM（TV-03），仅用于在云调用前拒绝明显错误配置。
 */
function assertIdentityScope(identity, registry, profile) {
  const reg = validateRegistry(registry);
  if (!identity || identity.profile !== profile) {
    reject(ENV_CODES.TARGET_MISMATCH, 'identity profile does not match target');
  }
  const own = reg.profiles[profile].cloudEnvId;
  const envs = identity.allowedEnvIds;
  if (!Array.isArray(envs) || envs.length !== 1 || envs[0] !== own) {
    reject(ENV_CODES.TARGET_MISMATCH, 'identity scope must be exactly its own environment');
  }
  if (identity.allowAll === true) reject(ENV_CODES.TARGET_MISMATCH, 'wildcard identity rejected');
}

/**
 * 守护任意云操作：先完成全部本地校验，最后才调用 createClient。
 * Production 写操作必须携带已通过校验的批准结果（由 deploy-guard 消费），否则拒绝。
 */
async function guardCloudOperation(input) {
  const { registry, profile, targetEnvId, operation, identity, approvalCheck, createClient } =
    input || {};
  if (typeof createClient !== 'function') {
    reject(ENV_CODES.CONFIG_INVALID, 'client factory must be injected explicitly');
  }
  const { entry } = resolveTarget(registry, profile, targetEnvId);
  if (identity !== undefined) assertIdentityScope(identity, registry, profile);
  if (!operation || typeof operation.name !== 'string') {
    reject(ENV_CODES.CONFIG_INVALID, 'operation required');
  }
  if (profile === 'production' && operation.write !== false) {
    if (typeof approvalCheck !== 'function') {
      reject(ENV_CODES.APPROVAL_REQUIRED, 'production write requires a one-time approval');
    }
    await approvalCheck({ targetEnvId: entry.cloudEnvId, operation });
  }
  const client = await createClient({ profile, targetEnvId: entry.cloudEnvId });
  return client;
}

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** 稳定序列化（键排序），用于清单/计划哈希。 */
function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

module.exports = {
  FUNCTION_NAMES,
  PROFILES,
  CLOUD_PROFILES,
  DEFAULT_CHANNELS,
  ENV_CODES,
  EnvPolicyError,
  isPlaceholder,
  isConcrete,
  findSecretKeys,
  validateRegistry,
  loadRegistry,
  resolveTarget,
  assertChannel,
  assertIdentityScope,
  guardCloudOperation,
  sha256,
  canonicalJson
};
