/**
 * 006 前端环境测试辅助：用隔离模块加载 services/cloud.js，并替换构建目标与 wx 模拟。
 * 全部为内存模拟，wx.cloud.* 只是 jest.fn，不触达任何网络。
 */
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', 'miniprogram');
const BUILD_TARGET = path.join(ROOT, 'utils', 'build-target.js');
const CLOUD = path.join(ROOT, 'services', 'cloud.js');

const TEST_BUILD = Object.freeze({
  profile: 'test',
  targetEnvId: 'env-fake-test-a1',
  sourceVersion: 'src-fake-0001',
  resourceInventoryHash: 'sha256-fake-inventory'
});
const PROD_BUILD = Object.freeze({
  profile: 'production',
  targetEnvId: 'env-fake-prod-b2',
  sourceVersion: 'src-fake-0001',
  resourceInventoryHash: 'sha256-fake-inventory'
});

function probeReply(build, overrides) {
  return {
    result: {
      ok: true,
      data: Object.assign(
        {
          profile: build.profile,
          actualEnvId: build.targetEnvId,
          buildTargetEnvId: build.targetEnvId,
          sourceVersion: build.sourceVersion,
          resourceInventoryHash: build.resourceInventoryHash
        },
        overrides || {}
      )
    }
  };
}

/**
 * 启动一个隔离的小程序云出口。
 * opts.build：构建目标；opts.envVersion：运行通道；opts.probe：握手返回（函数或对象）；
 * opts.business：业务返回；opts.adapter：离线适配器（默认移除全局适配器）。
 */
function boot(opts) {
  const o = opts || {};
  const calls = [];
  const wx = {
    getAccountInfoSync: jest.fn(() => ({ miniProgram: { envVersion: o.envVersion || '' } })),
    getStorageSync: jest.fn(() => 'env-from-storage'),
    getLaunchOptionsSync: jest.fn(() => ({ query: { env: 'env-from-query' } })),
    reLaunch: jest.fn(),
    cloud: {
      init: jest.fn(),
      callFunction: jest.fn(async (args) => {
        calls.push(args);
        if (args.data && args.data.action === 'config.environmentInfo') {
          const p = o.probe === undefined ? probeReply(o.build || {}) : o.probe;
          return typeof p === 'function' ? p(args) : p;
        }
        return o.business || { result: { ok: true, data: { done: true } } };
      }),
      uploadFile: jest.fn(async () => ({ fileID: 'cloud://fake/file.jpg' }))
    }
  };
  global.wx = wx;
  global.getApp = () => ({ globalData: {} });
  delete globalThis.__DEPT_OFFLINE_CLOUD__;
  let cloud;
  jest.isolateModules(() => {
    jest.doMock(BUILD_TARGET, () => o.build);
    cloud = require(CLOUD);
  });
  if (o.adapter) cloud.setOfflineAdapter(o.adapter);
  return { wx, cloud, calls };
}

module.exports = { boot, probeReply, TEST_BUILD, PROD_BUILD, ROOT };
