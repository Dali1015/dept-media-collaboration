/**
 * 006 T019 / T020：虚拟测试数据批次工具（仅 Test；ENV-010/011，AC13～AC15）。
 *
 * - 只有 preview-seed / preview-cleanup 两种命令行模式；真实执行留给 US2 的 G2/G3，
 *   命令行 execute 一律拒绝。executeSeed / executeCleanup 只接受注入的适配器，供离线测试验证语义。
 * - 所有拒绝（Production、未知/未核实环境、缺批次或清单、范围错配、审计/常驻账号）都发生在
 *   任何适配器调用之前；本文件不加载 wx-server-sdk、CloudBase SDK、CLI 或子进程，也不写审计。
 * - 对象 ID 由 runId 与数据包 key 确定性生成，重试不会重复创建；清理以 collection + id + 批次标记
 *   三者同时匹配，不按姓名/前缀/条件模糊匹配；整个 Test 重置不在本工具范围。
 * - 文件归属在 TV-05 关闭前无法证明：样片上传与文件清理只列入清单并标记 blocked，不执行。
 * - 批次标记字段 testRunId；runId 格式 YYYYMMDD-HHmmss-xxxx（xxxx 为 4 位小写字母数字）；
 *   对象 ID = runId-key（PM 于 11-03 决定）。批准与部署同一套：一次性、24 小时内、绑定目标环境。
 */
const fs = require('fs');
const path = require('path');
const policy = require('./environment-policy');
const { assertNoForbiddenArgs, assertApprovalBasics, consumeApproval } = require('./deploy-guard');

const { EnvPolicyError, ENV_CODES, sha256, canonicalJson } = policy;

/** 批次标记字段（PM 于 11-03 决定）。 */
const RUN_MARKER_FIELD = 'testRunId';
/** 与 cloudfunctions/_shared/constants.js COLLECTIONS 一致的候选 20 集合。 */
const KNOWN_COLLECTIONS = Object.freeze([
  'guidanceTypes',
  'guidanceTemplates',
  'guidanceEnabled',
  'taskGuidanceSnapshots',
  'taskCheckStates',
  'members',
  'joinApplications',
  'bindCodes',
  'invitations',
  'wechatBindings',
  'activities',
  'activityDecisions',
  'tasks',
  'taskParticipants',
  'exitRequests',
  'submissions',
  'teacherReviews',
  'auditLogs',
  'notifications',
  'configs'
]);
/** 审计永远不在 seed/cleanup 范围。 */
const PROTECTED_COLLECTIONS = Object.freeze(['auditLogs']);
/** 生产邀请/绑定凭证类集合不允许出现在虚拟数据包中。 */
const FIXTURE_FORBIDDEN_COLLECTIONS = Object.freeze(['auditLogs', 'invitations', 'bindCodes']);
const EXAMPLE_HOST_RE = /^([a-z0-9-]+\.)*(example\.(com|org|net)|[a-z0-9-]+\.example)$/i;
const RUN_ID_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[a-z0-9]{4}$/;
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const EXACT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const FUZZY_KEYS = ['name', 'prefix', 'filter', 'where', 'query', 'match', 'pattern'];
const REF_PREFIX = '@ref:';

function reject(code, message, details) {
  throw new EnvPolicyError(code, message, details);
}

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 只允许 Test：先于登记解析即拒绝 Production / 其他 profile。 */
function resolveTestTarget(registry, profile, targetEnvId) {
  if (profile !== 'test') reject(ENV_CODES.TARGET_MISMATCH, 'test data tool is Test-only');
  return policy.resolveTarget(registry, 'test', targetEnvId).entry;
}

/** runId 必须是 YYYYMMDD-HHmmss-xxxx，且日期时间真实存在（PM 于 11-03 决定）。 */
function isValidRunId(runId) {
  const m = typeof runId === 'string' ? RUN_ID_RE.exec(runId) : null;
  if (!m) return false;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, se));
  return (
    t.getUTCFullYear() === y &&
    t.getUTCMonth() === mo - 1 &&
    t.getUTCDate() === d &&
    h < 24 &&
    mi < 60 &&
    se < 60
  );
}

function assertRunId(runId) {
  if (!isValidRunId(runId)) {
    reject(ENV_CODES.CONFIG_INVALID, 'runId must match YYYYMMDD-HHmmss-xxxx');
  }
}

// ---------------------------------------------------------------- 数据包扫描（V017）

function scanString(where, key, value, issues) {
  if (/openid/i.test(key) && !/^test_[A-Za-z0-9_]+$/.test(value)) {
    issues.push(where + ': openid must start with test_');
  }
  const urls = value.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi) || [];
  for (const u of urls) {
    const m = /^(https?):\/\/([^/:?#]+)/i.exec(u);
    if (!m || !EXAMPLE_HOST_RE.test(m[2]))
      issues.push(where + ': only example-domain links allowed');
  }
  const emails = value.match(/[\w.+-]+@([\w-]+\.)+[\w-]+/g) || [];
  for (const e of emails) {
    if (!EXAMPLE_HOST_RE.test(e.split('@')[1])) issues.push(where + ': non-example email');
  }
  if (/(^|\D)1[3-9]\d{9}(\D|$)/.test(value)) issues.push(where + ': phone-like number');
  if (/(^|\D)\d{17}[\dXx](\D|$)/.test(value)) issues.push(where + ': id-card-like number');
}

function walk(value, where, key, issues) {
  if (typeof value === 'string') scanString(where, key, value, issues);
  else if (Array.isArray(value))
    value.forEach((v, i) => walk(v, where + '[' + i + ']', key, issues));
  else if (isPlainObject(value)) {
    for (const k of Object.keys(value)) walk(value[k], where + '.' + k, k, issues);
  }
}

/** 返回问题列表；空列表才可用于 seed。 */
function scanFixture(fixture) {
  const issues = [];
  if (!isPlainObject(fixture) || !Array.isArray(fixture.objects) || !fixture.objects.length) {
    return ['fixture.objects required'];
  }
  for (const k of policy.findSecretKeys(fixture)) issues.push(k + ': secret-like key');
  walk(fixture, 'fixture', '', issues);
  const keys = new Set();
  fixture.objects.forEach((o, i) => {
    const at = 'objects[' + i + ']';
    if (!isPlainObject(o) || !KEY_RE.test(o.key || '')) issues.push(at + ': key required');
    else if (keys.has(o.key)) issues.push(at + ': duplicate key');
    else keys.add(o.key);
    if (!o || KNOWN_COLLECTIONS.indexOf(o.collection) < 0) issues.push(at + ': unknown collection');
    if (o && FIXTURE_FORBIDDEN_COLLECTIONS.indexOf(o.collection) >= 0) {
      issues.push(at + ': collection not allowed in virtual data');
    }
    if (!o || !isPlainObject(o.data)) issues.push(at + ': data required');
    else if (o.data._id !== undefined || o.data[RUN_MARKER_FIELD] !== undefined) {
      issues.push(at + ': _id / run marker are assigned by the tool');
    }
  });
  fixture.objects.forEach((o, i) => {
    walkRefs(o && o.data, (ref) => {
      if (!keys.has(ref)) issues.push('objects[' + i + ']: unknown ref ' + ref);
    });
  });
  (fixture.samples || []).forEach((s, i) => {
    const at = 'samples[' + i + ']';
    if (!isPlainObject(s) || !KEY_RE.test(s.key || '')) issues.push(at + ': key required');
    if (!s || !/^generated:/.test(s.source || '') || s.license !== 'synthetic') {
      issues.push(at + ': samples must be locally generated synthetic content');
    }
  });
  return issues;
}

function walkRefs(value, fn) {
  if (typeof value === 'string' && value.indexOf(REF_PREFIX) === 0)
    fn(value.slice(REF_PREFIX.length));
  else if (Array.isArray(value)) value.forEach((v) => walkRefs(v, fn));
  else if (isPlainObject(value)) Object.keys(value).forEach((k) => walkRefs(value[k], fn));
}

function resolveRefs(value, idOf) {
  if (typeof value === 'string' && value.indexOf(REF_PREFIX) === 0) {
    return idOf(value.slice(REF_PREFIX.length));
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, idOf));
  if (isPlainObject(value)) {
    const out = {};
    for (const k of Object.keys(value)) out[k] = resolveRefs(value[k], idOf);
    return out;
  }
  return value;
}

function objectId(runId, key) {
  return runId + '-' + key;
}

function planHashOf(plan) {
  const copy = Object.assign({}, plan);
  delete copy.planHash;
  delete copy.mode;
  delete copy.state;
  return sha256(canonicalJson(copy));
}

// ---------------------------------------------------------------- seed（T019）

/** 默认预览：只生成计划，不接触任何适配器。 */
function planSeed(input) {
  const { registry, profile, targetEnvId, runId, fixture, createdBy, now } = input || {};
  const entry = resolveTestTarget(registry, profile, targetEnvId);
  assertRunId(runId);
  if (!policy.isConcrete(createdBy)) reject(ENV_CODES.CONFIG_INVALID, 'createdBy required');
  const issues = scanFixture(fixture);
  if (issues.length) reject(ENV_CODES.CONFIG_INVALID, 'fixture rejected', issues);
  const idOf = (key) => objectId(runId, key);
  const plan = {
    mode: 'preview',
    state: 'planned',
    operation: 'seed',
    runId,
    targetEnvId: entry.cloudEnvId,
    fixtureHash: sha256(canonicalJson(fixture)),
    createdBy,
    createdAt: (now || new Date()).toISOString(),
    objects: fixture.objects.map((o) => ({
      collection: o.collection,
      id: idOf(o.key),
      data: Object.assign(resolveRefs(o.data, idOf), { [RUN_MARKER_FIELD]: runId })
    })),
    files: (fixture.samples || []).map((s) => ({
      key: s.key,
      cloudPath: 'test-runs/' + runId + '/samples/' + s.key,
      status: 'blocked',
      reason: 'file ownership unverified until TV-05'
    }))
  };
  plan.planHash = planHashOf(plan);
  return plan;
}

function validateDataApproval(record, plan, now) {
  assertApprovalBasics(record, now);
  const s = record.scope || {};
  if (s.targetEnvId !== plan.targetEnvId) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval target does not match');
  }
  if (s.operation !== plan.operation || s.runId !== plan.runId || s.planHash !== plan.planHash) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval scope does not match this plan');
  }
}

/** 执行前的共同校验；全部通过才返回，期间不调用适配器。 */
function precheck(input, operation, methods) {
  const { registry, targetEnvId, plan, expectedPlanHash, approval, ledgerDir, adapter, now } =
    input || {};
  const entry = resolveTestTarget(registry, input && input.profile, targetEnvId);
  if (!isPlainObject(plan) || plan.operation !== operation) {
    reject(ENV_CODES.CONFIG_INVALID, operation + ' plan required');
  }
  assertRunId(plan.runId);
  if (plan.targetEnvId !== entry.cloudEnvId) {
    reject(ENV_CODES.TARGET_MISMATCH, 'plan target does not match');
  }
  if (planHashOf(plan) !== plan.planHash || expectedPlanHash !== plan.planHash) {
    reject(ENV_CODES.CONFIG_INVALID, 'plan changed since preview');
  }
  if (!adapter || methods.some((m) => typeof adapter[m] !== 'function')) {
    reject(ENV_CODES.CONFIG_INVALID, 'data adapter must be injected explicitly');
  }
  const at = now || new Date();
  validateDataApproval(approval, plan, at);
  consumeApproval(approval, ledgerDir, at);
  return at;
}

async function executeSeed(input) {
  precheck(input, 'seed', ['getDocument', 'createDocument']);
  const { plan, adapter } = input;
  const results = plan.objects.map((o) => ({
    collection: o.collection,
    id: o.id,
    status: 'pending'
  }));
  let state = 'running';
  for (let i = 0; i < plan.objects.length && state === 'running'; i++) {
    const o = plan.objects[i];
    try {
      const existing = await adapter.getDocument(o.collection, o.id);
      if (existing) {
        if (existing[RUN_MARKER_FIELD] === plan.runId) results[i].status = 'existing';
        else {
          results[i].status = 'conflict';
          state = 'partial';
        }
      } else {
        await adapter.createDocument(o.collection, o.id, o.data);
        results[i].status = 'created';
      }
    } catch (e) {
      results[i].status = 'failed';
      results[i].error = String((e && e.message) || e);
      state = 'partial';
    }
  }
  if (state === 'running') state = 'completed';
  return {
    runId: plan.runId,
    targetEnvId: plan.targetEnvId,
    fixtureHash: plan.fixtureHash,
    createdBy: plan.createdBy,
    createdAt: plan.createdAt,
    state,
    objects: results,
    files: plan.files.slice(),
    retryList: results.filter((r) => r.status !== 'created' && r.status !== 'existing')
  };
}

// ---------------------------------------------------------------- cleanup（T020）

function planCleanup(input) {
  const { registry, profile, targetEnvId, runManifest, protectedIds } = input || {};
  const entry = resolveTestTarget(registry, profile, targetEnvId);
  if (!isPlainObject(runManifest)) reject(ENV_CODES.CONFIG_INVALID, 'run manifest required');
  assertRunId(runManifest.runId);
  const runId = runManifest.runId;
  if (runManifest.targetEnvId !== entry.cloudEnvId) {
    reject(ENV_CODES.TARGET_MISMATCH, 'run manifest belongs to another target');
  }
  if (!policy.isConcrete(runManifest.fixtureHash)) {
    reject(ENV_CODES.CONFIG_INVALID, 'run manifest fixtureHash required');
  }
  if (!Array.isArray(runManifest.objects) || !runManifest.objects.length) {
    reject(ENV_CODES.CONFIG_INVALID, 'run manifest objects required');
  }
  const protectedSet = new Set(protectedIds || []);
  const deletions = runManifest.objects.map((o, i) => {
    const at = 'objects[' + i + ']';
    if (!isPlainObject(o)) reject(ENV_CODES.CONFIG_INVALID, at + ' invalid');
    if (FUZZY_KEYS.some((k) => o[k] !== undefined)) {
      reject(ENV_CODES.CONFIG_INVALID, at + ' fuzzy selectors are not accepted');
    }
    if (PROTECTED_COLLECTIONS.indexOf(o.collection) >= 0) {
      reject(ENV_CODES.CONFIG_INVALID, at + ' audit records are never cleaned');
    }
    if (KNOWN_COLLECTIONS.indexOf(o.collection) < 0) {
      reject(ENV_CODES.CONFIG_INVALID, at + ' unknown collection');
    }
    if (typeof o.id !== 'string' || !EXACT_ID_RE.test(o.id) || o.id.indexOf(runId + '-') !== 0) {
      reject(ENV_CODES.CONFIG_INVALID, at + ' exact id of this run required');
    }
    if (protectedSet.has(o.id))
      reject(ENV_CODES.CONFIG_INVALID, at + ' resident account protected');
    return { collection: o.collection, id: o.id, expectedMarker: runId };
  });
  const plan = {
    mode: 'preview',
    state: 'previewed',
    operation: 'cleanup',
    runId,
    targetEnvId: entry.cloudEnvId,
    fixtureHash: runManifest.fixtureHash,
    deletions,
    files: (runManifest.files || []).map((f) => ({
      key: f && f.key,
      cloudPath: f && f.cloudPath,
      status: 'blocked',
      reason: 'file ownership unverified until TV-05'
    }))
  };
  plan.planHash = planHashOf(plan);
  return plan;
}

async function executeCleanup(input) {
  const at = precheck(input, 'cleanup', ['getDocument', 'deleteDocument']);
  const { plan, adapter, approval } = input;
  const results = plan.deletions.map((d) => ({
    collection: d.collection,
    id: d.id,
    status: 'pending'
  }));
  let state = 'running';
  for (let i = 0; i < plan.deletions.length && state === 'running'; i++) {
    const d = plan.deletions[i];
    try {
      const doc = await adapter.getDocument(d.collection, d.id);
      if (!doc) results[i].status = 'absent';
      else if (doc[RUN_MARKER_FIELD] !== d.expectedMarker || (doc._id && doc._id !== d.id)) {
        results[i].status = 'mismatch';
        state = 'partial';
      } else {
        await adapter.deleteDocument(d.collection, d.id);
        results[i].status = 'deleted';
      }
    } catch (e) {
      results[i].status = 'failed';
      results[i].error = String((e && e.message) || e);
      state = 'partial';
    }
  }
  if (state === 'running') state = 'completed';
  // 清理记录由调用方保留；本工具不删除、不改写审计。
  return {
    runId: plan.runId,
    targetEnvId: plan.targetEnvId,
    approvalId: approval.approvalId,
    planHash: plan.planHash,
    finishedAt: at.toISOString(),
    state,
    results,
    files: plan.files.slice(),
    retainedCollections: PROTECTED_COLLECTIONS.slice()
  };
}

// ---------------------------------------------------------------- CLI（仅预览）

function readJson(file, label) {
  if (!file) reject(ENV_CODES.CONFIG_INVALID, label + ' file required');
  try {
    return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (e) {
    return reject(ENV_CODES.CONFIG_INVALID, label + ' file not readable');
  }
}

function parseCli(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)$/.exec(argv[i]);
    if (!m || i + 1 >= argv.length) reject(ENV_CODES.CONFIG_INVALID, 'unexpected argument');
    out[m[1]] = argv[++i];
  }
  return out;
}

function runCli(argv) {
  assertNoForbiddenArgs(argv);
  const a = parseCli(argv);
  const registry = readJson(a.registry, 'registry');
  if (a.mode === 'preview-seed') {
    return planSeed({
      registry,
      profile: a.profile,
      targetEnvId: a['target-env-id'],
      runId: a['run-id'],
      createdBy: a['created-by'],
      fixture: readJson(a.fixture, 'fixture')
    });
  }
  if (a.mode === 'preview-cleanup') {
    return planCleanup({
      registry,
      profile: a.profile,
      targetEnvId: a['target-env-id'],
      runManifest: readJson(a['run-manifest'], 'run manifest')
    });
  }
  return reject(
    ENV_CODES.APPROVAL_REQUIRED,
    'only preview-seed / preview-cleanup are available; execution is reserved for G2/G3'
  );
}

if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(runCli(process.argv.slice(2)), null, 2) + '\n');
  } catch (e) {
    process.stderr.write('[manage-test-data] rejected: ' + e.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = {
  RUN_MARKER_FIELD,
  isValidRunId,
  PROTECTED_COLLECTIONS,
  scanFixture,
  planSeed,
  executeSeed,
  planCleanup,
  executeCleanup,
  runCli
};
