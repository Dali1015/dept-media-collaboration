/**
 * 006 T009：云函数请求内实际 ENV 核验（V005/V006；ENV-001/005）。
 * wx-server-sdk 为虚拟模拟；环境不符时业务 store、成员解析、审计与存储调用必须为零。
 * 错误码为候选值（待确认），只断言 ok=false 与零调用。
 */
const path = require('path');
const { SHARED, FUNCTIONS, TARGET, makeSdk } = require('../helpers/server-env');

let mockSdk;
// 代理到当前测试的 mockSdk：模块缓存跨 isolateModules 时仍能逐测试计数。
jest.mock(
  'wx-server-sdk',
  () =>
    new Proxy(
      {},
      {
        get: (_t, key) => mockSdk[key],
        set: (_t, key, value) => {
          mockSdk[key] = value;
          return true;
        }
      }
    ),
  { virtual: true }
);

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  console.error.mockRestore();
});

function load(env) {
  mockSdk = makeSdk(env);
  let mod;
  jest.isolateModules(() => {
    mod = {
      serve: require(path.join(SHARED, 'serve')),
      db: require(path.join(SHARED, 'db'))
    };
  });
  return mod;
}

function businessActions() {
  return { 'task.list': jest.fn(async () => ({ items: [] })) };
}

function expectNoBusinessAccess(actions) {
  expect(mockSdk.database).not.toHaveBeenCalled();
  expect(mockSdk.collection).not.toHaveBeenCalled();
  expect(mockSdk.uploadFile).not.toHaveBeenCalled();
  expect(mockSdk.callFunction).not.toHaveBeenCalled();
  for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled();
}

describe('V005/V006 实际环境拒绝', () => {
  test.each([
    ['缺失', undefined],
    ['空字符串', ''],
    ['local', 'local'],
    ['unknown', 'unknown'],
    ['其他环境', 'env-fake-prod-b2'],
    ['大小写不同', 'ENV-FAKE-TEST-A1']
  ])('ENV %s：返回环境错误，业务读写为零', async (_l, env) => {
    const { serve } = load(env);
    const actions = businessActions();
    const main = serve.makeMain(actions, 'task', { loadBuildTarget: () => TARGET });
    const res = await main({ action: 'task.list' });
    expect(res.ok).toBe(false);
    expectNoBusinessAccess(actions);
  });

  test('event.env / 客户端标签不能冒充实际环境', async () => {
    const { serve } = load('env-fake-prod-b2');
    const actions = businessActions();
    const main = serve.makeMain(actions, 'task', { loadBuildTarget: () => TARGET });
    const res = await main({ action: 'task.list', env: TARGET.targetEnvId, profile: 'test' });
    expect(res.ok).toBe(false);
    expectNoBusinessAccess(actions);
  });

  test.each([
    ['缺少构建目标文件', () => require('./does-not-exist.json')],
    ['构建目标为空对象', () => ({})],
    ['Development 用途', () => Object.assign({}, TARGET, { profile: 'development' })],
    ['目标为占位', () => Object.assign({}, TARGET, { targetEnvId: 'your-env-id' })],
    ['目标为 local', () => Object.assign({}, TARGET, { targetEnvId: 'local' })],
    ['源版本缺失', () => Object.assign({}, TARGET, { sourceVersion: '' })]
  ])('%s：拒绝且不加载 SDK', async (_l, loader) => {
    const { serve } = load(TARGET.targetEnvId);
    const actions = businessActions();
    const res = await serve.makeMain(actions, 'task', { loadBuildTarget: loader })({
      action: 'task.list'
    });
    expect(res.ok).toBe(false);
    expect(mockSdk.init).not.toHaveBeenCalled();
    expect(mockSdk.getWXContext).not.toHaveBeenCalled();
    expectNoBusinessAccess(actions);
  });

  test('环境一致时才进入原业务链路', async () => {
    const { serve } = load(TARGET.targetEnvId);
    const actions = businessActions();
    const res = await serve.makeMain(actions, 'task', { loadBuildTarget: () => TARGET })({
      action: 'task.list'
    });
    // 原鉴权链路仍生效：计数桩中无成员绑定 → 被原规则拒绝，但已到达数据库。
    expect(mockSdk.database).toHaveBeenCalled();
    expect(res).toHaveProperty('ok');
  });

  test('每次请求重新读取 ENV，不缓存请求外上下文', async () => {
    let current = TARGET.targetEnvId;
    const { serve } = load(() => current);
    const actions = businessActions();
    const main = serve.makeMain(actions, 'task', { loadBuildTarget: () => TARGET });
    await main({ action: 'task.list' });
    const dbCalls = mockSdk.database.mock.calls.length;
    current = 'local';
    const res = await main({ action: 'task.list' });
    expect(res.ok).toBe(false);
    expect(mockSdk.database.mock.calls.length).toBe(dbCalls);
  });

  test('SDK 只初始化到 DYNAMIC_CURRENT_ENV，显式 env 覆盖被拒绝', () => {
    const { db } = load(TARGET.targetEnvId);
    expect(() => db.initCloud('env-fake-prod-b2')).toThrow();
    expect(() => db.getDatabase('env-fake-prod-b2')).toThrow();
    expect(mockSdk.init).not.toHaveBeenCalled();
    db.initCloud();
    expect(mockSdk.init).toHaveBeenCalledWith({ env: mockSdk.DYNAMIC_CURRENT_ENV });
  });

  test('源码树中的 13 个函数入口缺少构建目标即失败关闭，SDK 调用为零', async () => {
    const names = require('../../scripts/environment-policy').FUNCTION_NAMES;
    for (const name of names) {
      mockSdk = makeSdk(TARGET.targetEnvId);
      let main;
      jest.isolateModules(() => {
        main = require(path.join(FUNCTIONS, name, 'index.js')).main;
      });
      const res = await main({ action: name + '.anything' });
      expect(res.ok).toBe(false);
      expect(mockSdk.init).not.toHaveBeenCalled();
      expect(mockSdk.database).not.toHaveBeenCalled();
    }
  });

  test('V006：FakeStore 直接注入路径（handleEvent）保持离线可用', async () => {
    mockSdk = makeSdk(undefined);
    const { handleEvent } = require(path.join(SHARED, 'serve'));
    const { FakeStore } = require('../helpers/fake-store');
    const store = new FakeStore();
    const res = await handleEvent({}, store, 'wx-none', { action: 'auth.login' }, 'auth');
    expect(res).toHaveProperty('ok');
    expect(mockSdk.init).not.toHaveBeenCalled();
    expect(mockSdk.getWXContext).not.toHaveBeenCalled();
  });
});
