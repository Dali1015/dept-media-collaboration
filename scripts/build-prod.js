/**
 * 006 D4：Production 一键构建（npm run build:prod，上线当天只跑这一条）。
 *
 * 固定：profile=production，登记=config/environments.local.json（Git 忽略，不入库），
 * sourceVersion=当前 HEAD 完整 commit，releaseId=prod-<本地时间>-<短 commit>。
 * 顺序：先校验登记（占位值、verified 等保护均不放宽）→ 再要求 miniprogram/、cloudfunctions/、
 * infrastructure/ 无未提交改动（保证产物与 commit 一致）→ 读取本机 project.config.json 生成
 * 产物根的 project.config.json（PM 11-03）→ 调用 build-environment 生成产物。
 * 纯本地：只读本地文件和 git，不加载 SDK/CLI，不读 project.private.config.json，不访问网络。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const policy = require('./environment-policy');
const { buildArtifact } = require('./build-environment');

const ROOT = path.resolve(__dirname, '..');
const REGISTRY_FILE = path.join(ROOT, 'config', 'environments.local.json');
const SOURCE_DIRS = ['miniprogram', 'cloudfunctions', 'infrastructure'];

/** 产物 project.config.json 从本机配置照抄的字段；目录与 AppID 另行固定，其余字段一律不带。 */
const PROJECT_CONFIG_KEYS = ['compileType', 'projectname', 'libVersion', 'setting', 'condition'];

/**
 * 读取本机仓库根 project.config.json（开发者工具写入真实 AppID 的那份，仓库内为 touristappid），
 * 生成产物用配置：目录固定为产物内 miniprogram/、cloudfunctions/，AppID 须与登记 production.appId 一致。
 * 只读这一个文件；绝不读取 project.private.config.json。
 */
function projectConfigFor(root, entry) {
  const file = path.join(root, 'project.config.json');
  let local;
  try {
    local = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new policy.EnvPolicyError(
      policy.ENV_CODES.CONFIG_INVALID,
      'local project.config.json missing or invalid'
    );
  }
  const appid = local && typeof local.appid === 'string' ? local.appid.trim() : '';
  if (!appid || appid === 'touristappid' || !policy.isConcrete(appid)) {
    throw new policy.EnvPolicyError(
      policy.ENV_CODES.CONFIG_INVALID,
      'local project.config.json appid missing or placeholder; import the project in WeChat DevTools first'
    );
  }
  if (appid !== entry.appId) {
    throw new policy.EnvPolicyError(
      policy.ENV_CODES.CONFIG_INVALID,
      'local project.config.json appid differs from registry production.appId'
    );
  }
  const out = { miniprogramRoot: 'miniprogram/', cloudfunctionRoot: 'cloudfunctions/' };
  PROJECT_CONFIG_KEYS.forEach((k) => {
    if (local[k] !== undefined) out[k] = local[k];
  });
  out.appid = appid;
  return out;
}

function git(args, root) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function releaseIdFor(commit, now) {
  const d = now || new Date();
  const stamp =
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds());
  return 'prod-' + stamp + '-' + commit.slice(0, 8);
}

/** 依次校验并构建；任何一步失败抛出 EnvPolicyError。opts 供测试注入。 */
function buildProd(opts) {
  const o = opts || {};
  const root = o.root || ROOT;
  const registry = o.registry || policy.loadRegistry(o.registryFile || REGISTRY_FILE);
  const entry = registry.profiles.production;
  // 与 build-environment 相同的保护：未 verified 即拒绝（不放宽）。
  policy.resolveTarget(registry, 'production', entry.cloudEnvId);
  const gitRun = o.git || ((args) => git(args, root));
  const commit = gitRun(['rev-parse', 'HEAD']);
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new policy.EnvPolicyError(policy.ENV_CODES.CONFIG_INVALID, 'cannot read HEAD commit');
  }
  const dirty = gitRun(['status', '--porcelain', '--untracked-files=no', '--', ...SOURCE_DIRS]);
  if (dirty) {
    throw new policy.EnvPolicyError(
      policy.ENV_CODES.CONFIG_INVALID,
      'uncommitted changes in source; commit or restore them before build:prod',
      dirty.split('\n')
    );
  }
  const projectConfig = projectConfigFor(root, entry);
  return buildArtifact({
    root,
    projectConfig,
    outRoot: o.outRoot,
    inventoryFile: o.inventoryFile,
    profile: 'production',
    releaseId: o.releaseId || releaseIdFor(commit, o.now),
    sourceVersion: commit,
    registry
  });
}

if (require.main === module) {
  try {
    const { outDir, manifest } = buildProd();
    console.log(
      JSON.stringify(
        {
          outDir,
          artifactHash: manifest.artifactHash,
          sourceVersion: manifest.sourceVersion,
          targetEnvId: manifest.targetEnvId
        },
        null,
        2
      )
    );
  } catch (e) {
    console.error('[build:prod] rejected: ' + e.message);
    if (e.details && e.details.length) console.error(' - ' + e.details.join('\n - '));
    process.exit(1);
  }
}

module.exports = { buildProd, releaseIdFor, projectConfigFor, REGISTRY_FILE };
