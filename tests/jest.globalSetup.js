/**
 * Jest 全局初始化：先同步 _shared 到各云函数 shared/ 子目录，
 * 保证契约测试经 ./shared/ 引用的是最新共享代码。
 */
const { execFileSync } = require('child_process');
const path = require('path');

module.exports = function globalSetup() {
  const script = path.join(__dirname, '..', 'scripts', 'sync-shared.js');
  execFileSync(process.execPath, [script], { stdio: 'inherit' });
};
