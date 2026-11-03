/**
 * 构建目标（006 T007）。仓库内只保留 Development 默认值：离线、无云目标。
 * Test/Production 构建由 scripts/build-environment.js 在 build/<profile>/<releaseId>/ 产物中整体替换本文件，
 * 不得在源码中手工填写真实环境 ID（宪章 IV / VIII）。
 */
module.exports = {
  profile: 'development',
  targetEnvId: '',
  sourceVersion: '',
  resourceInventoryHash: ''
};
