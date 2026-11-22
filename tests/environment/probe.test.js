/**
 * 006 T010：config.environmentInfo 项目自定义纯元数据探针（V007；ENV-013/018）。
 * 只断言规格列出的 5 个字段；业务 store、成员解析、审计、建集合与管理员初始化调用为零。
 */
const path = require('path');
const { SHARED, FUNCTIONS, TARGET, makeSdk } = require('../helpers/server-env');
const { boot, TEST_BUILD } = require('../helpers/miniprogram-env');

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

const FIELDS = [
  'actualEnvId',
  'buildTargetEnvId',
  'profile',
  'resourceInventoryHash',
  'sourceVersion'
];

function configMain(env, loader) {
  mockSdk = makeSdk(env);
  let main;
  let logic;
  jest.isolateModules(() => {
    const { makeMain } = require(path.join(SHARED, 'serve'));
    logic = require(path.join(FUNCTIONS, 'config', 'logic'));
    main = makeMain(logic.actions, 'config', {
      probes: logic.probes,
      loadBuildTarget: loader || (() => TARGET)
    });
  });
  return { main, logic };
}

afterEach(() => {
  delete global.wx;
  delete global.getApp;
});

test('环境一致：只返回 5 个白名单字段，业务读写为零', async () => {
  const { main } = configMain(TARGET.targetEnvId);
  const res = await main({ action: 'config.environmentInfo' });
  expect(res.ok).toBe(true);
  expect(Object.keys(res.data).sort()).toEqual(FIELDS);
  expect(res.data).toEqual({
    profile: 'test',
    actualEnvId: TARGET.targetEnvId,
    buildTargetEnvId: TARGET.targetEnvId,
    sourceVersion: TARGET.sourceVersion,
    resourceInventoryHash: TARGET.resourceInventoryHash
  });
  expect(JSON.stringify(res)).not.toContain('wx-fake-openid');
  expect(mockSdk.database).not.toHaveBeenCalled();
  expect(mockSdk.collection).not.toHaveBeenCalled();
});

test.each([
  ['env/target 参数', { env: 'env-fake-prod-b2', targetEnvId: 'env-fake-prod-b2' }],
  ['单个多余字段', { foo: 1 }],
  ['空值多余字段', { profile: undefined }]
])('探针多余输入（%s）→ 拒绝，不返回元数据，业务读写为零', async (_l, extra) => {
  const { main } = configMain(TARGET.targetEnvId);
  const res = await main(Object.assign({ action: 'config.environmentInfo' }, extra));
  expect(res.ok).toBe(false);
  expect(res.data).toBeUndefined();
  expect(JSON.stringify(res)).not.toContain(TARGET.targetEnvId);
  expect(mockSdk.database).not.toHaveBeenCalled();
  expect(mockSdk.collection).not.toHaveBeenCalled();
});

test('平台注入的 userInfo 不算多余输入：仍返回 5 个字段', async () => {
  const { main } = configMain(TARGET.targetEnvId);
  const res = await main({
    action: 'config.environmentInfo',
    userInfo: { appId: 'wx-fake-app-test', openId: 'wx-fake-openid' }
  });
  expect(res.ok).toBe(true);
  expect(Object.keys(res.data).sort()).toEqual(FIELDS);
});

test('调用链附带 tcbContext：忽略其中的环境和身份，只返回可信五项元数据', async () => {
  const { main } = configMain(TARGET.targetEnvId);
  const res = await main({
    action: 'config.environmentInfo',
    userInfo: { openId: 'untrusted-user' },
    tcbContext: { ENV: 'env-other', OPENID: 'untrusted-user', sourceVersion: 'untrusted-version' }
  });
  expect(res.ok).toBe(true);
  expect(Object.keys(res.data).sort()).toEqual(FIELDS);
  expect(res.data.actualEnvId).toBe(TARGET.targetEnvId);
  expect(res.data.sourceVersion).toBe(TARGET.sourceVersion);
  expect(JSON.stringify(res)).not.toMatch(/untrusted|env-other|tcbContext/);
  expect(mockSdk.database).not.toHaveBeenCalled();
  expect(mockSdk.collection).not.toHaveBeenCalled();
});

test('附带 tcbContext 仍不能夹带目标参数或绕过错误实际环境', async () => {
  const good = configMain(TARGET.targetEnvId);
  const extra = await good.main({
    action: 'config.environmentInfo',
    tcbContext: {},
    env: TARGET.targetEnvId
  });
  expect(extra.ok).toBe(false);
  expect(extra.data).toBeUndefined();
  expect(mockSdk.database).not.toHaveBeenCalled();

  const bad = configMain('env-other');
  const mismatch = await bad.main({
    action: 'config.environmentInfo',
    tcbContext: { ENV: TARGET.targetEnvId }
  });
  expect(mismatch.ok).toBe(false);
  expect(mismatch.error.code).toBe('ENV_TARGET_MISMATCH');
  expect(mismatch.data).toBeUndefined();
  expect(mockSdk.database).not.toHaveBeenCalled();
  expect(mockSdk.collection).not.toHaveBeenCalled();
});

test.each([['local'], ['env-fake-prod-b2'], [''], [undefined]])(
  '实际环境 %s：探针也被拒绝，不返回元数据',
  async (env) => {
    const { main } = configMain(env);
    const res = await main({ action: 'config.environmentInfo' });
    expect(res.ok).toBe(false);
    expect(res.data).toBeUndefined();
    expect(mockSdk.database).not.toHaveBeenCalled();
  }
);

test('构建目标缺失：探针拒绝', async () => {
  const { main } = configMain(TARGET.targetEnvId, () => null);
  const res = await main({ action: 'config.environmentInfo' });
  expect(res.ok).toBe(false);
  expect(mockSdk.init).not.toHaveBeenCalled();
});

test('探针不是业务 action：不能经 handleEvent 跳过鉴权，其他 config action 仍走原授权', async () => {
  const { logic } = configMain(TARGET.targetEnvId);
  expect(logic.actions['config.environmentInfo']).toBeUndefined();
  expect(Object.keys(logic.probes)).toEqual(['config.environmentInfo']);
  const { main } = configMain(TARGET.targetEnvId);
  await main({ action: 'config.update' });
  expect(mockSdk.database).toHaveBeenCalled();
});

test('其他函数不暴露探针：auth 上调用 config.environmentInfo 进入原授权链路', async () => {
  mockSdk = makeSdk(TARGET.targetEnvId);
  let main;
  jest.isolateModules(() => {
    const { makeMain } = require(path.join(SHARED, 'serve'));
    main = makeMain(require(path.join(FUNCTIONS, 'auth', 'logic')).actions, 'auth', {
      loadBuildTarget: () => TARGET
    });
  });
  const res = await main({ action: 'config.environmentInfo' });
  expect(res.ok).toBe(false);
});

test('前端：握手前不调用 auth.login/profile；握手失败后两者均不调用', async () => {
  const ok = boot({ build: TEST_BUILD, envVersion: 'develop' });
  ok.cloud.init();
  await ok.cloud.callFunction('auth', 'auth.login');
  expect(ok.calls[0].data.action).toBe('config.environmentInfo');

  const bad = boot({
    build: TEST_BUILD,
    envVersion: 'develop',
    probe: { result: { ok: false, error: { code: 'X' } } }
  });
  bad.cloud.init();
  await expect(bad.cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
  await expect(bad.cloud.callFunction('auth', 'auth.profile')).rejects.toBeInstanceOf(Error);
  expect(bad.calls.map((c) => c.data.action)).toEqual(['config.environmentInfo']);
});
