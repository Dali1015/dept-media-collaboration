/**
 * 共享代码同步脚本（T013a；006 T012 固定 13 函数与全量清单）。
 * 将 cloudfunctions/_shared 下所有 .js 复制到固定 13 个云函数的 shared/ 子目录，
 * 使各云函数可独立部署并 require('./shared/...')。
 * - 函数名单固定（scripts/environment-policy.js FUNCTION_NAMES），缺少入口或出现未登记函数目录时失败；
 * - 清除 shared/ 中 _shared 已不存在的残留文件，避免旧代码混入；
 * - 共享文件数量以实际清单为准，不硬编码。
 * 运行时通过 `npm run sync:shared`（或 pretest 自动）执行。
 */
const fs = require('fs');
const path = require('path');
const { FUNCTION_NAMES } = require('./environment-policy');

const ROOT = path.resolve(__dirname, '..');
const SKIP = new Set(['_shared', 'node_modules']);

function paths(root) {
  const cloudDir = path.join(root || ROOT, 'cloudfunctions');
  return { cloudDir, sharedDir: path.join(cloudDir, '_shared') };
}

/** 校验函数目录与固定名单完全一致，并且每个函数都有入口与依赖清单。 */
function listFunctions(root) {
  const { cloudDir } = paths(root);
  const present = fs.readdirSync(cloudDir).filter((name) => {
    const full = path.join(cloudDir, name);
    return fs.statSync(full).isDirectory() && !SKIP.has(name) && !name.startsWith('.');
  });
  const problems = [];
  for (const name of present) {
    if (FUNCTION_NAMES.indexOf(name) < 0) problems.push('unexpected function directory: ' + name);
  }
  for (const name of FUNCTION_NAMES) {
    for (const file of ['index.js', 'package.json']) {
      if (!fs.existsSync(path.join(cloudDir, name, file))) {
        problems.push('missing ' + name + '/' + file);
      }
    }
  }
  if (problems.length) throw new Error('[sync-shared] ' + problems.join('; '));
  return FUNCTION_NAMES.slice();
}

/** _shared 中参与同步的共享文件清单（排序）。 */
function listSharedFiles(root) {
  const { sharedDir } = paths(root);
  return fs
    .readdirSync(sharedDir)
    .filter((f) => f.endsWith('.js') && fs.statSync(path.join(sharedDir, f)).isFile())
    .sort();
}

/** 把共享清单完整复制到 destDir（覆盖同名，删除残留）。返回复制的文件名。 */
function copySharedInto(destDir, root, files) {
  const { sharedDir } = paths(root);
  const list = files || listSharedFiles(root);
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(destDir)) {
    if (list.indexOf(entry) < 0)
      fs.rmSync(path.join(destDir, entry), { recursive: true, force: true });
  }
  for (const f of list) fs.copyFileSync(path.join(sharedDir, f), path.join(destDir, f));
  return list;
}

function syncShared(options) {
  const opts = options || {};
  const root = opts.root || ROOT;
  const log = opts.log || console.log;
  const { cloudDir } = paths(root);
  const fns = listFunctions(root);
  const files = listSharedFiles(root);
  for (const fn of fns) {
    copySharedInto(path.join(cloudDir, fn, 'shared'), root, files);
    log(`[sync-shared] ${fn}: synced ${files.length} shared files`);
  }
  log(`[sync-shared] done: ${fns.length} functions, ${fns.length * files.length} copies`);
  return { functions: fns, files };
}

if (require.main === module) {
  try {
    syncShared();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

module.exports = { syncShared, listFunctions, listSharedFiles, copySharedInto };
