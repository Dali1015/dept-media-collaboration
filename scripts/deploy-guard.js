/**
 * 006 T014 / T016：部署与资源差异的本地保护逻辑（scripts/deploy-environment.ps1 的核心）。
 *
 * - 只支持 preview（部署预览）与 plan-schema（资源差异计划）；执行适配器在 TV-02 关闭前不启用，
 *   命令行 execute 一律拒绝。executeDeployment 仅供离线测试注入模拟适配器验证顺序/停止语义。
 * - 目标必须显式给出且与登记、产物清单一致；Test 身份不能指向 Production；
 *   批准是结构化记录（审批人/时间/范围），绑定 targetEnvId + artifactHash + planHash + operationScope，
 *   只能消费一次；命令行 --yes/--force/“已批准=true”一律拒绝。
 * - 不加载 SDK、CLI 或子进程；所有拒绝都发生在任何适配器调用之前。
 */
const fs = require('fs');
const path = require('path');
const policy = require('./environment-policy');
const { verifyArtifact } = require('./build-environment');

const { EnvPolicyError, ENV_CODES, FUNCTION_NAMES, sha256, canonicalJson } = policy;

const FORBIDDEN_ARG_RES = [/^-{0,2}(y|yes|force|f)$/i, /approv|批准|confirm(ed)?\s*=|=\s*true$/i];
const APPROVAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const OPERATIONS = ['update-function-code'];
/** PM 于 11-03 决定：批准一次性有效，批准时间须在过去 24 小时内。 */
const APPROVAL_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const COMMIT_RE = /^[0-9a-f]{7,40}$/;

function reject(code, message, details) {
  throw new EnvPolicyError(code, message, details);
}

/** 拒绝任何试图以命令行文本代替受控批准的参数。 */
function assertNoForbiddenArgs(args) {
  for (const a of args || []) {
    if (FORBIDDEN_ARG_RES.some((re) => re.test(String(a)))) {
      reject(ENV_CODES.APPROVAL_REQUIRED, 'command-line approval/force flags are not accepted');
    }
  }
}

function normalizeScope(scope) {
  if (!scope || OPERATIONS.indexOf(scope.operation) < 0) {
    reject(ENV_CODES.CONFIG_INVALID, 'explicit operation scope required');
  }
  const fns = scope.functions;
  if (
    !Array.isArray(fns) ||
    !fns.length ||
    new Set(fns).size !== fns.length ||
    fns.some((f) => FUNCTION_NAMES.indexOf(f) < 0)
  ) {
    reject(ENV_CODES.CONFIG_INVALID, 'operation scope functions must be a subset of the fixed 13');
  }
  // 按固定名单排序，计划与批准与输入顺序无关。
  return {
    operation: scope.operation,
    functions: FUNCTION_NAMES.filter((f) => fns.indexOf(f) >= 0)
  };
}

/** 生成部署预览计划；不调用任何适配器。 */
function planDeployment(input) {
  const o = input || {};
  assertNoForbiddenArgs(o.args);
  const { entry } = policy.resolveTarget(o.registry, o.profile, o.targetEnvId);
  policy.assertIdentityScope(o.identity, o.registry, o.profile);
  if (!o.artifactDir) reject(ENV_CODES.CONFIG_INVALID, 'artifact directory required');
  const manifest = verifyArtifact(o.artifactDir);
  if (manifest.profile !== o.profile || manifest.targetEnvId !== entry.cloudEnvId) {
    reject(ENV_CODES.TARGET_MISMATCH, 'artifact was built for another target');
  }
  const operationScope = normalizeScope(o.operationScope);
  const body = {
    profile: o.profile,
    targetEnvId: entry.cloudEnvId,
    releaseId: manifest.releaseId,
    sourceVersion: manifest.sourceVersion,
    artifactHash: manifest.artifactHash,
    manifestHash: manifest.manifestHash,
    operationScope,
    steps: operationScope.functions.map((fn) => ({
      function: fn,
      action: operationScope.operation
    }))
  };
  return Object.assign({}, body, { planHash: sha256(canonicalJson(body)) });
}

function isIsoTime(v) {
  return (
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) &&
    !isNaN(Date.parse(v))
  );
}

/**
 * 批准记录的共同字段（部署与测试数据共用）：approvalId、具体审批人、status=approved，
 * approvedAt 为过去 24 小时内的 ISO 时间（PM 11-03 决定）。
 */
function assertApprovalBasics(record, now) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'structured approval record required');
  }
  if (!APPROVAL_ID_RE.test(record.approvalId || '')) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approvalId required');
  }
  if (!policy.isConcrete(record.approver)) reject(ENV_CODES.APPROVAL_REQUIRED, 'approver required');
  if (!isIsoTime(record.approvedAt)) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approvedAt must be an ISO time');
  }
  const age = now.getTime() - Date.parse(record.approvedAt);
  if (age < 0) reject(ENV_CODES.APPROVAL_REQUIRED, 'approvedAt is in the future');
  if (age > APPROVAL_MAX_AGE_MS) reject(ENV_CODES.APPROVAL_REQUIRED, 'approval expired (24h)');
  if (record.status !== 'approved') reject(ENV_CODES.APPROVAL_REQUIRED, 'approval not active');
}

/**
 * 校验结构化部署批准记录（Test 与 Production 同一套，PM 11-03 决定）。scope 须与本次计划逐项一致：
 * targetEnvId、commit（= 产物 sourceVersion，须为 git 提交号）、artifactHash、planHash、operationScope。
 */
function validateApproval(record, plan, opts) {
  const now = (opts && opts.now) || new Date();
  assertApprovalBasics(record, now);
  const s = record.scope || {};
  if (s.targetEnvId !== plan.targetEnvId) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval target does not match');
  }
  if (!COMMIT_RE.test(s.commit || '') || s.commit !== plan.sourceVersion) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval commit does not match the artifact');
  }
  if (
    s.artifactHash !== plan.artifactHash ||
    s.planHash !== plan.planHash ||
    canonicalJson(s.operationScope || null) !== canonicalJson(plan.operationScope)
  ) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval scope does not match this plan');
  }
  return record;
}

/** 受控消费：以独占创建方式写入台账，已存在即视为复用并拒绝；失败不会恢复为 approved。 */
function consumeApproval(record, ledgerDir, now) {
  if (!ledgerDir) reject(ENV_CODES.APPROVAL_REQUIRED, 'approval ledger required');
  fs.mkdirSync(ledgerDir, { recursive: true });
  const file = path.join(ledgerDir, record.approvalId + '.consumed.json');
  let fd;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (e) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'approval already consumed');
  }
  try {
    fs.writeSync(
      fd,
      JSON.stringify({
        approvalId: record.approvalId,
        consumedAt: (now || new Date()).toISOString()
      })
    );
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 逐项执行（仅离线测试注入模拟适配器）。顺序：重新校验产物与计划 → 校验批准 →
 * Production 完整 ID 确认 → 消费批准 → 逐函数执行；失败或结果未知立即停止，其余标 skipped。
 */
async function executeDeployment(input) {
  const o = input || {};
  if (!o.adapter || typeof o.adapter.updateFunctionCode !== 'function') {
    reject(ENV_CODES.CONFIG_INVALID, 'deployment adapter must be injected explicitly');
  }
  const plan = planDeployment(o);
  if (o.expectedPlanHash !== plan.planHash) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'plan changed since review; re-plan and re-approve');
  }
  validateApproval(o.approval, plan, { now: o.now });
  if (o.profile === 'production' && o.confirmTargetEnvId !== plan.targetEnvId) {
    reject(ENV_CODES.APPROVAL_REQUIRED, 'production requires typing the full target env id');
  }
  consumeApproval(o.approval, o.ledgerDir, o.now);
  const records = [];
  let stopped = false;
  for (const step of plan.steps) {
    const rec = {
      function: step.function,
      targetEnvId: plan.targetEnvId,
      sourceVersion: plan.sourceVersion,
      planHash: plan.planHash,
      status: 'skipped'
    };
    records.push(rec);
    if (stopped) continue;
    try {
      const res = await o.adapter.updateFunctionCode({
        targetEnvId: plan.targetEnvId,
        functionName: step.function,
        artifactDir: o.artifactDir
      });
      rec.status = res && res.status === 'success' ? 'success' : 'unknown';
    } catch (e) {
      rec.status = 'failed';
    }
    if (rec.status !== 'success') stopped = true;
  }
  return { planHash: plan.planHash, completed: !stopped, records };
}

function indexSignature(ix) {
  return canonicalJson({ keys: ix.keys || [], unique: !!ix.unique });
}

/**
 * T016 资源差异计划（离线；当前状态须来自获批的只读证据）。
 * 相同定义 → skip；新集合/新非唯一索引 → create（Production 一律 block）；
 * 同名不同定义、异名同定义、新唯一索引、待删除对象、规则变化 → block。
 */
function planSchema(input) {
  const o = input || {};
  if (policy.CLOUD_PROFILES.indexOf(o.profile) < 0) {
    reject(ENV_CODES.CONFIG_INVALID, 'explicit test/production profile required');
  }
  for (const [label, obj] of [
    ['desired', o.desired],
    ['current', o.current]
  ]) {
    if (!obj || !Array.isArray(obj.collections)) {
      reject(ENV_CODES.CONFIG_INVALID, label + ' collections required');
    }
    const keys = policy.findSecretKeys(obj);
    if (keys.length) reject(ENV_CODES.CONFIG_INVALID, label + ' contains secret-like fields', keys);
  }
  const items = [];
  const add = (item) => items.push(item);
  const currentByName = new Map(o.current.collections.map((c) => [c.name, c]));
  const desiredNames = new Set(o.desired.collections.map((c) => c.name));
  for (const d of o.desired.collections) {
    const c = currentByName.get(d.name);
    if (!c) {
      add({
        kind: 'collection',
        collection: d.name,
        decision: o.profile === 'production' ? 'block' : 'create',
        reason:
          o.profile === 'production' ? 'production structure changes need separate approval' : 'new'
      });
      for (const ix of d.indexes || []) {
        add({
          kind: 'index',
          collection: d.name,
          name: ix.name,
          decision: ix.unique || o.profile === 'production' ? 'block' : 'create',
          reason: ix.unique ? 'new unique index risk' : 'new'
        });
      }
    } else {
      const sameRules = canonicalJson(d.rules || null) === canonicalJson(c.rules || null);
      add({
        kind: 'rules',
        collection: d.name,
        decision: sameRules ? 'skip' : 'block',
        reason: sameRules ? 'same' : 'rules changed'
      });
      const curIdx = new Map((c.indexes || []).map((ix) => [ix.name, ix]));
      const desIdxNames = new Set((d.indexes || []).map((ix) => ix.name));
      for (const ix of d.indexes || []) {
        const existing = curIdx.get(ix.name);
        if (existing) {
          const same = indexSignature(existing) === indexSignature(ix);
          add({
            kind: 'index',
            collection: d.name,
            name: ix.name,
            decision: same ? 'skip' : 'block',
            reason: same ? 'same' : 'same name, different definition'
          });
        } else if ((c.indexes || []).some((e) => indexSignature(e) === indexSignature(ix))) {
          add({
            kind: 'index',
            collection: d.name,
            name: ix.name,
            decision: 'block',
            reason: 'same definition under another name'
          });
        } else {
          add({
            kind: 'index',
            collection: d.name,
            name: ix.name,
            decision: ix.unique || o.profile === 'production' ? 'block' : 'create',
            reason: ix.unique ? 'new unique index risk' : 'new'
          });
        }
      }
      for (const ix of c.indexes || []) {
        if (!desIdxNames.has(ix.name)) {
          add({
            kind: 'index',
            collection: d.name,
            name: ix.name,
            decision: 'block',
            reason: 'deletion candidate'
          });
        }
      }
    }
  }
  for (const c of o.current.collections) {
    if (!desiredNames.has(c.name)) {
      add({
        kind: 'collection',
        collection: c.name,
        decision: 'block',
        reason: 'deletion candidate'
      });
    }
  }
  const body = { profile: o.profile, items };
  return Object.assign(body, {
    blocked: items.some((i) => i.decision === 'block'),
    planHash: sha256(canonicalJson(body))
  });
}

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return reject(ENV_CODES.CONFIG_INVALID, label + ' file missing or invalid');
  }
}

const CLI_FLAGS = [
  '--mode',
  '--profile',
  '--target-env-id',
  '--artifact-dir',
  '--registry',
  '--identity',
  '--functions',
  '--current-schema'
];

function parseCli(argv) {
  assertNoForbiddenArgs(argv);
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (CLI_FLAGS.indexOf(argv[i]) < 0 || argv[i + 1] === undefined) {
      reject(ENV_CODES.CONFIG_INVALID, 'unsupported argument: ' + argv[i]);
    }
    a[argv[i].slice(2)] = argv[i + 1];
  }
  return a;
}

/** 命令行入口：仅 preview / plan-schema；execute 在 TV-02 关闭前不启用。 */
function runCli(argv, root) {
  const a = parseCli(argv);
  const base = root || path.resolve(__dirname, '..');
  if (a.mode === 'preview') {
    return planDeployment({
      args: argv,
      registry: policy.loadRegistry(a.registry),
      profile: a.profile,
      targetEnvId: a['target-env-id'],
      artifactDir: a['artifact-dir'],
      identity: readJson(a.identity, 'identity'),
      operationScope: {
        operation: 'update-function-code',
        functions: String(a.functions || '')
          .split(',')
          .filter(Boolean)
      }
    });
  }
  if (a.mode === 'plan-schema') {
    policy.resolveTarget(policy.loadRegistry(a.registry), a.profile, a['target-env-id']);
    return planSchema({
      profile: a.profile,
      desired: readJson(path.join(base, 'infrastructure', 'cloud-resources.json'), 'inventory'),
      current: readJson(a['current-schema'], 'current schema evidence')
    });
  }
  return reject(
    ENV_CODES.CONFIG_INVALID,
    'only preview / plan-schema are available; execution adapter is disabled until TV-02 closes'
  );
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(runCli(process.argv.slice(2)), null, 2));
  } catch (e) {
    console.error('[deploy-guard] rejected: ' + e.message);
    if (e.details && e.details.length) console.error(' - ' + e.details.join('\n - '));
    process.exit(1);
  }
}

module.exports = {
  planDeployment,
  validateApproval,
  consumeApproval,
  executeDeployment,
  planSchema,
  runCli,
  assertNoForbiddenArgs,
  assertApprovalBasics,
  APPROVAL_MAX_AGE_MS
};
