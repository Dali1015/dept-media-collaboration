/**
 * 006 T012：生成独立目标的固定产物（ENV-006/018，V008）。
 *
 * build/<profile>/<releaseId>/ 必须是新目录（不可变候选），包含：
 * - miniprogram/：源码副本，utils/build-target.js 替换为本次构建目标；
 * - cloudfunctions/<13 函数>/：入口、依赖清单，shared/ 由 _shared 全量重新复制并写入 shared/build-target.json；
 * - project.config.json（可选，input.projectConfig 提供时；build:prod 必给）：开发者工具导入用；
 * - manifest.json：每个文件 sha256、共享文件清单、manifestHash、artifactHash。
 * 拒绝：登记无效/未核实、13 函数缺失或多余、私人配置/.env 混入、内容中出现秘密值、目录已存在。
 * 纯本地文件操作：不加载 SDK/CLI，不读取 project.private.config.json，不访问网络。
 */
const fs = require('fs');
const path = require('path');
const policy = require('./environment-policy');
const shared = require('./sync-shared');

const { EnvPolicyError, ENV_CODES, FUNCTION_NAMES, sha256, canonicalJson } = policy;
const ROOT = path.resolve(__dirname, '..');

/** 文件名黑名单（PM 11-03 口径）：私人配置、.env* 一律不得进入产物。 */
const FORBIDDEN_NAME_RE = /^(project\.private\.config\.json|\.env(\..*)?)$/i;
/** 内容关键字扫描：秘密字段名 + 赋值的字面值，或私钥/云 API 密钥形态。 */
const SECRET_CONTENT_RES = [
  /\b(app[-_]?secret|secret[-_]?(id|key)|bootstrap[-_]?token|tcb[-_]?secret\w*|password|passwd|private[-_]?key|access[-_]?key|api[-_]?key)\b["']?\s*[:=]\s*["'`][^"'`\s]{4,}["'`]/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKID[A-Za-z0-9]{13,}\b/
];
const TEXT_EXT_RE = /\.(js|json|wxml|wxss|wxs|md|txt|ts|html|css|yml|yaml)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git']);
const RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function fail(message, details) {
  throw new EnvPolicyError(ENV_CODES.CONFIG_INVALID, message, details);
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** 递归列出目录文件（相对路径，posix，排序）；skip 返回 true 时跳过该目录。 */
function walk(dir, skip) {
  const out = [];
  (function rec(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = toPosix(path.relative(dir, full));
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !(skip && skip(rel))) rec(full);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  })(dir);
  return out.sort();
}

/** 扫描文件名黑名单与内容秘密；返回问题列表（不输出命中的值）。 */
function scanForSecrets(baseDir, files) {
  const problems = [];
  for (const rel of files) {
    const name = rel.split('/').pop();
    if (FORBIDDEN_NAME_RE.test(name)) {
      problems.push('forbidden file: ' + rel);
      continue;
    }
    if (!TEXT_EXT_RE.test(name)) continue;
    const text = fs.readFileSync(path.join(baseDir, rel), 'utf8');
    if (SECRET_CONTENT_RES.some((re) => re.test(text)))
      problems.push('secret-like content: ' + rel);
  }
  return problems;
}

function buildTargetJs(target) {
  return (
    '/** 由 scripts/build-environment.js 生成的构建目标（固定产物内，请勿手改）。 */\n' +
    'module.exports = ' +
    JSON.stringify(target, null, 2) +
    ';\n'
  );
}

function loadInventory(file) {
  let inv;
  try {
    inv = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail('resource inventory missing or invalid');
  }
  const secretKeys = policy.findSecretKeys(inv);
  if (secretKeys.length) fail('resource inventory contains secret-like fields', secretKeys);
  const names = (inv.functions || []).map((f) => f.name);
  if (canonicalJson(names) !== canonicalJson(FUNCTION_NAMES.slice())) {
    fail('resource inventory functions must be the fixed 13');
  }
  return inv;
}

function hashFiles(dir, files) {
  const out = {};
  for (const rel of files) out[rel] = sha256(fs.readFileSync(path.join(dir, rel)));
  return out;
}

function computeHashes(manifestBody) {
  const manifestHash = sha256(canonicalJson(manifestBody));
  const artifactHash = sha256(
    canonicalJson({
      profile: manifestBody.profile,
      targetEnvId: manifestBody.targetEnvId,
      sourceVersion: manifestBody.sourceVersion,
      resourceInventoryHash: manifestBody.resourceInventoryHash,
      files: manifestBody.files
    })
  );
  return { manifestHash, artifactHash };
}

/**
 * 构建固定产物。必填：profile、releaseId、sourceVersion、registry；
 * 可选：root（源码根）、outRoot（默认 <root>/build）、inventoryFile、
 * projectConfig（对象，写入产物根 project.config.json 并计入 manifest）。
 */
function buildArtifact(input) {
  const o = input || {};
  const root = o.root || ROOT;
  if (policy.CLOUD_PROFILES.indexOf(o.profile) < 0)
    fail('explicit test/production profile required');
  if (!RELEASE_ID_RE.test(o.releaseId || '') || policy.isPlaceholder(o.releaseId)) {
    fail('explicit releaseId required');
  }
  if (!policy.isConcrete(o.sourceVersion)) fail('explicit sourceVersion required');
  const reg = policy.validateRegistry(o.registry);
  const entry = reg.profiles[o.profile];
  policy.resolveTarget(reg, o.profile, entry.cloudEnvId);

  const inventoryFile =
    o.inventoryFile || path.join(root, 'infrastructure', 'cloud-resources.json');
  const inventory = loadInventory(inventoryFile);
  const resourceInventoryHash = sha256(canonicalJson(inventory));

  const fns = shared.listFunctions(root);
  const sharedFiles = shared.listSharedFiles(root);
  const cloudDir = path.join(root, 'cloudfunctions');
  const miniDir = path.join(root, 'miniprogram');

  // 源码检查（构建前）：黑名单文件与秘密内容。
  const miniFiles = walk(miniDir);
  const problems = scanForSecrets(miniDir, miniFiles).map((p) => 'miniprogram: ' + p);
  const fnFiles = {};
  for (const fn of fns) {
    fnFiles[fn] = walk(path.join(cloudDir, fn), (rel) => rel === 'shared');
    problems.push(
      ...scanForSecrets(path.join(cloudDir, fn), fnFiles[fn]).map((p) => fn + ': ' + p)
    );
  }
  problems.push(
    ...scanForSecrets(path.join(cloudDir, '_shared'), sharedFiles).map((p) => '_shared: ' + p)
  );
  if (problems.length) fail('source rejected', problems);

  const outRoot = o.outRoot || path.join(root, 'build');
  const outDir = path.join(outRoot, o.profile, o.releaseId);
  if (fs.existsSync(outDir)) fail('artifact directory already exists (immutable)');
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  fs.mkdirSync(outDir);

  const target = {
    profile: o.profile,
    targetEnvId: entry.cloudEnvId,
    sourceVersion: o.sourceVersion,
    resourceInventoryHash
  };
  try {
    for (const rel of miniFiles) {
      const dest = path.join(outDir, 'miniprogram', rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (rel === 'utils/build-target.js') fs.writeFileSync(dest, buildTargetJs(target));
      else fs.copyFileSync(path.join(miniDir, rel), dest);
    }
    for (const fn of fns) {
      for (const rel of fnFiles[fn]) {
        const dest = path.join(outDir, 'cloudfunctions', fn, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(cloudDir, fn, rel), dest);
      }
      const sharedDest = path.join(outDir, 'cloudfunctions', fn, 'shared');
      shared.copySharedInto(sharedDest, root, sharedFiles);
      fs.writeFileSync(
        path.join(sharedDest, 'build-target.json'),
        JSON.stringify(target, null, 2) + '\n'
      );
    }
    if (o.projectConfig) {
      fs.writeFileSync(
        path.join(outDir, 'project.config.json'),
        JSON.stringify(o.projectConfig, null, 2) + '\n'
      );
    }
    const files = walk(outDir);
    const body = {
      schemaVersion: 1,
      releaseId: o.releaseId,
      profile: o.profile,
      targetEnvId: entry.cloudEnvId,
      sourceVersion: o.sourceVersion,
      resourceInventoryHash,
      functions: fns,
      sharedFiles: sharedFiles.concat(['build-target.json']).sort(),
      files: hashFiles(outDir, files)
    };
    const manifest = Object.assign({}, body, computeHashes(body));
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    verifyArtifact(outDir);
    return { outDir, manifest };
  } catch (e) {
    // 构建失败不留下半成品候选目录。
    fs.rmSync(outDir, { recursive: true, force: true });
    throw e;
  }
}

/** 重新计算并核对产物；任何差异抛出 EnvPolicyError。返回清单。 */
function verifyArtifact(outDir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  } catch (e) {
    fail('artifact manifest missing or invalid');
  }
  const problems = [];
  const files = walk(outDir).filter((f) => f !== 'manifest.json');
  const listed = Object.keys(manifest.files || {}).sort();
  if (canonicalJson(files) !== canonicalJson(listed))
    problems.push('file list differs from manifest');
  for (const rel of files) {
    if (
      manifest.files[rel] &&
      manifest.files[rel] !== sha256(fs.readFileSync(path.join(outDir, rel)))
    ) {
      problems.push('hash mismatch: ' + rel);
    }
  }
  const body = Object.assign({}, manifest);
  delete body.manifestHash;
  delete body.artifactHash;
  const hashes = computeHashes(body);
  if (hashes.manifestHash !== manifest.manifestHash) problems.push('manifestHash mismatch');
  if (hashes.artifactHash !== manifest.artifactHash) problems.push('artifactHash mismatch');
  if (canonicalJson(manifest.functions) !== canonicalJson(FUNCTION_NAMES.slice())) {
    problems.push('functions must be the fixed 13');
  }
  const fnDir = path.join(outDir, 'cloudfunctions');
  const presentFns = fs.existsSync(fnDir) ? fs.readdirSync(fnDir).sort() : [];
  if (canonicalJson(presentFns) !== canonicalJson(FUNCTION_NAMES.slice())) {
    problems.push('artifact function directories differ from fixed 13');
  }
  const sharedSet = canonicalJson((manifest.sharedFiles || []).slice().sort());
  let reference = null;
  for (const fn of FUNCTION_NAMES) {
    const sd = path.join(fnDir, fn, 'shared');
    const list = fs.existsSync(sd) ? fs.readdirSync(sd).sort() : [];
    if (canonicalJson(list) !== sharedSet)
      problems.push(fn + ': shared files differ from manifest');
    const hashes2 = list.map((f) => manifest.files['cloudfunctions/' + fn + '/shared/' + f]);
    if (reference === null) reference = canonicalJson(hashes2);
    else if (canonicalJson(hashes2) !== reference) problems.push(fn + ': shared content differs');
  }
  const expectedTarget = {
    profile: manifest.profile,
    targetEnvId: manifest.targetEnvId,
    sourceVersion: manifest.sourceVersion,
    resourceInventoryHash: manifest.resourceInventoryHash
  };
  const btPath = path.join(fnDir, 'config', 'shared', 'build-target.json');
  try {
    if (
      canonicalJson(JSON.parse(fs.readFileSync(btPath, 'utf8'))) !== canonicalJson(expectedTarget)
    ) {
      problems.push('server build target differs from manifest');
    }
  } catch (e) {
    problems.push('server build target missing');
  }
  problems.push(...scanForSecrets(outDir, files));
  if (problems.length) fail('artifact verification failed', problems);
  return manifest;
}

function parseArgs(argv) {
  const out = {};
  const allowed = ['--profile', '--release-id', '--source-version', '--registry'];
  for (let i = 0; i < argv.length; i += 2) {
    if (allowed.indexOf(argv[i]) < 0 || argv[i + 1] === undefined) {
      fail('unsupported argument: ' + argv[i]);
    }
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

if (require.main === module) {
  try {
    const a = parseArgs(process.argv.slice(2));
    const { outDir, manifest } = buildArtifact({
      profile: a.profile,
      releaseId: a['release-id'],
      sourceVersion: a['source-version'],
      registry: policy.loadRegistry(a.registry)
    });
    console.log(JSON.stringify({ outDir, artifactHash: manifest.artifactHash }, null, 2));
  } catch (e) {
    console.error('[build-environment] rejected: ' + e.message);
    if (e.details && e.details.length) console.error(' - ' + e.details.join('\n - '));
    process.exit(1);
  }
}

module.exports = { buildArtifact, verifyArtifact, scanForSecrets, FORBIDDEN_NAME_RE };
