/**
 * 006 服务端环境测试辅助：wx-server-sdk 使用 jest 虚拟模拟（mockSdk），所有 SDK 方法计数；
 * 数据库驱动为计数桩，任何 collection 访问都会被记录，用于断言“业务读写为零”。
 */
const path = require('path');

const SHARED = path.join(__dirname, '..', '..', 'cloudfunctions', '_shared');
const FUNCTIONS = path.join(__dirname, '..', '..', 'cloudfunctions');

const TARGET = Object.freeze({
  profile: 'test',
  targetEnvId: 'env-fake-test-a1',
  sourceVersion: 'src-fake-0001',
  resourceInventoryHash: 'sha256-fake-inventory'
});

function makeSdk(env) {
  const collection = jest.fn(() => ({
    doc: () => ({
      get: async () => ({ data: null }),
      update: async () => ({}),
      set: async () => ({})
    }),
    where: () => ({
      get: async () => ({ data: [] }),
      update: async () => ({ stats: { updated: 0 } })
    }),
    add: async () => ({ _id: 'x' })
  }));
  const database = jest.fn(() => ({ collection, runTransaction: jest.fn() }));
  return {
    DYNAMIC_CURRENT_ENV: Symbol('DYNAMIC_CURRENT_ENV'),
    init: jest.fn(),
    database,
    collection,
    uploadFile: jest.fn(),
    getTempFileURL: jest.fn(),
    callFunction: jest.fn(),
    getWXContext: jest.fn(() => ({
      ENV: typeof env === 'function' ? env() : env,
      OPENID: 'wx-fake-openid'
    }))
  };
}

module.exports = { SHARED, FUNCTIONS, TARGET, makeSdk };
