/**
 * 共享代码同步脚本（T013a）。
 * 将 cloudfunctions/_shared 下所有 .js 复制到每个云函数的 shared/ 子目录，
 * 使各云函数可独立部署并 require('./shared/...')。
 * 运行时通过 `npm run sync:shared`（或 pretest 自动）执行。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CLOUD_DIR = path.join(ROOT, 'cloudfunctions');
const SHARED_DIR = path.join(CLOUD_DIR, '_shared');

const SKIP = new Set(['_shared', 'node_modules']);

function listFunctions() {
  return fs
    .readdirSync(CLOUD_DIR)
    .filter((name) => {
      const full = path.join(CLOUD_DIR, name);
      return fs.statSync(full).isDirectory() && !SKIP.has(name) && !name.startsWith('.');
    });
}

function copySharedInto(targetDir) {
  const dest = path.join(targetDir, 'shared');
  fs.mkdirSync(dest, { recursive: true });
  const files = fs.readdirSync(SHARED_DIR).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    fs.copyFileSync(path.join(SHARED_DIR, f), path.join(dest, f));
  }
  return files.length;
}

function main() {
  const fns = listFunctions();
  let total = 0;
  for (const fn of fns) {
    const n = copySharedInto(path.join(CLOUD_DIR, fn));
    console.log(`[sync-shared] ${fn}: synced ${n} shared files`);
    total += n;
  }
  console.log(`[sync-shared] done: ${fns.length} functions, ${total} copies`);
}

main();