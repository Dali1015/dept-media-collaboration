/**
 * 006 产物测试辅助：把当前源码（miniprogram、cloudfunctions 不含 node_modules/shared、资源清单）
 * 复制到临时目录，供构建/部署测试修改，不触碰工作区。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const created = [];

function copyTree(src, dest) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'shared') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyTree(s, d);
    } else {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    }
  }
}

function tempSource() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'env006-src-'));
  created.push(root);
  for (const dir of ['miniprogram', 'cloudfunctions', 'infrastructure']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    copyTree(path.join(REPO, dir), path.join(root, dir));
  }
  return root;
}

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'env006-'));
  created.push(dir);
  return dir;
}

/** 删除本测试文件创建的全部临时目录。 */
function cleanupTemp() {
  while (created.length) fs.rmSync(created.pop(), { recursive: true, force: true });
}

module.exports = { tempSource, tempDir, cleanupTemp, REPO };
