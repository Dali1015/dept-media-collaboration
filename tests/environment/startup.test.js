/**
 * 006 T006 / T008：小程序启动与调用出口的环境锁定（V001～V004；ENV-001/002/003/004/009/013）。
 * 全部为离线模拟：wx.cloud.* 是 jest.fn，断言错误目标与网络调用次数为 0。
 * 错误码为候选值（待确认），只断言“被拒绝”而不断言具体字符串。
 */
const fs = require('fs');
const path = require('path');
const { boot, probeReply, TEST_BUILD, PROD_BUILD, ROOT } = require('../helpers/miniprogram-env');

const DEV_BUILD = {
  profile: 'development',
  targetEnvId: '',
  sourceVersion: '',
  resourceInventoryHash: ''
};

afterEach(() => {
  delete global.wx;
  delete global.getApp;
});

function networkCalls(wx) {
  return (
    wx.cloud.init.mock.calls.length +
    wx.cloud.callFunction.mock.calls.length +
    wx.cloud.uploadFile.mock.calls.length
  );
}

describe('V001 Development 离线', () => {
  test('启动不初始化云能力；未注入离线适配器时业务调用被拒绝，网络调用为零', async () => {
    const { wx, cloud } = boot({ build: DEV_BUILD, envVersion: 'develop' });
    const ctx = cloud.init();
    expect(ctx.ok).toBe(true);
    expect(ctx.offline).toBe(true);
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
    await expect(cloud.uploadFile('guidance/a.jpg', '/tmp/a.jpg')).rejects.toBeInstanceOf(Error);
    expect(networkCalls(wx)).toBe(0);
  });

  test('注入离线适配器后业务调用只走适配器（FakeStore 路径），wx.cloud 调用为零', async () => {
    const adapter = {
      callFunction: jest.fn(async () => ({ result: { ok: true, data: { offline: true } } })),
      uploadFile: jest.fn(async () => ({ fileID: 'fake://local.jpg' }))
    };
    const { wx, cloud } = boot({ build: DEV_BUILD, envVersion: 'develop', adapter });
    cloud.init();
    await expect(cloud.callFunction('task', 'task.list', { filter: {} })).resolves.toEqual({
      offline: true
    });
    await expect(cloud.uploadFile('guidance/a.jpg', '/tmp/a.jpg')).resolves.toBe(
      'fake://local.jpg'
    );
    expect(adapter.callFunction).toHaveBeenCalledTimes(1);
    expect(networkCalls(wx)).toBe(0);
  });

  test.each(['trial', 'release'])('Development 产物在 %s 通道拒绝', async (envVersion) => {
    const { wx, cloud } = boot({ build: DEV_BUILD, envVersion });
    expect(cloud.init().ok).toBe(false);
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
    expect(networkCalls(wx)).toBe(0);
  });

  test('Development 产物携带云目标即拒绝（不得默认连接）', async () => {
    const { wx, cloud } = boot({
      build: Object.assign({}, DEV_BUILD, { targetEnvId: 'env-fake-test-a1' }),
      envVersion: 'develop'
    });
    expect(cloud.init().ok).toBe(false);
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
    expect(networkCalls(wx)).toBe(0);
  });
});

describe('V002 缺失/占位/无效配置失败关闭', () => {
  const bad = [
    ['空字符串', ''],
    ['空白', '   '],
    ['undefined', undefined],
    ['模板 your-env-id', 'your-env-id'],
    ['xxx', 'xxx'],
    ['TODO', 'TODO'],
    ['尖括号模板', '<TEST_CLOUD_ENV_ID>']
  ];
  test.each(bad)('Test 目标为%s：不初始化云能力、不发请求', async (_label, targetEnvId) => {
    const { wx, cloud } = boot({
      build: Object.assign({}, TEST_BUILD, { targetEnvId }),
      envVersion: 'develop'
    });
    expect(cloud.init().ok).toBe(false);
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
    expect(networkCalls(wx)).toBe(0);
  });

  test.each([
    ['缺少构建目标', undefined],
    ['未知用途', Object.assign({}, TEST_BUILD, { profile: 'staging' })],
    ['缺少源版本', Object.assign({}, TEST_BUILD, { sourceVersion: '' })],
    ['资源清单哈希为占位', Object.assign({}, TEST_BUILD, { resourceInventoryHash: 'TODO' })]
  ])('%s：拒绝且网络为零', async (_label, build) => {
    const { wx, cloud } = boot({ build, envVersion: 'develop' });
    expect(cloud.init().ok).toBe(false);
    await expect(cloud.callFunction('auth', 'auth.profile')).rejects.toBeInstanceOf(Error);
    expect(networkCalls(wx)).toBe(0);
  });
});

describe('V003 运行通道（离线部分；Nywa 11-03 决定 Production 接受三种版本）', () => {
  test.each([
    ['test', 'develop', true, TEST_BUILD],
    ['test', 'trial', true, TEST_BUILD],
    ['test', 'release', false, TEST_BUILD],
    ['test', '', false, TEST_BUILD],
    ['production', 'develop', true, PROD_BUILD],
    ['production', 'trial', true, PROD_BUILD],
    ['production', 'release', true, PROD_BUILD],
    ['production', '', false, PROD_BUILD],
    ['production', 'preview', false, PROD_BUILD]
  ])('%s 构建在 "%s" 通道 → 允许=%s', async (_p, envVersion, allowed, build) => {
    const { wx, cloud } = boot({ build, envVersion });
    expect(cloud.init().ok).toBe(allowed);
    if (allowed) {
      expect(wx.cloud.init).toHaveBeenCalledWith({ env: build.targetEnvId, traceUser: true });
      await cloud.callFunction('task', 'task.list');
      for (const [args] of wx.cloud.callFunction.mock.calls) {
        expect(args.config).toEqual({ env: build.targetEnvId });
      }
    } else {
      await expect(cloud.callFunction('task', 'task.list')).rejects.toBeInstanceOf(Error);
      expect(networkCalls(wx)).toBe(0);
    }
  });
});

describe('握手（V007 前端部分）', () => {
  test('握手成功后才发业务请求；顺序为探针→业务', async () => {
    const { wx, cloud, calls } = boot({ build: TEST_BUILD, envVersion: 'trial' });
    cloud.init();
    await cloud.callFunction('auth', 'auth.login');
    await cloud.callFunction('auth', 'auth.profile');
    expect(calls.map((c) => c.data.action)).toEqual([
      'config.environmentInfo',
      'auth.login',
      'auth.profile'
    ]);
    expect(wx.cloud.callFunction.mock.calls[0][0].name).toBe('config');
  });

  const failures = [
    ['多出字段', probeReply(TEST_BUILD, { openid: 'leak' })],
    ['实际环境不符', probeReply(TEST_BUILD, { actualEnvId: 'env-fake-prod-b2' })],
    ['构建目标不符', probeReply(TEST_BUILD, { buildTargetEnvId: 'env-fake-other' })],
    ['用途不符', probeReply(TEST_BUILD, { profile: 'production' })],
    ['源版本不符', probeReply(TEST_BUILD, { sourceVersion: 'src-other' })],
    ['资源清单不符', probeReply(TEST_BUILD, { resourceInventoryHash: 'sha256-other' })],
    ['服务端拒绝', { result: { ok: false, error: { code: 'ANY' } } }],
    ['空响应', {}]
    // F3（PM 11-03）：调用本身失败（超时/传输失败）不再算校验失败，见 handshake-retry.test.js
  ];
  test.each(failures)('%s：拒绝且不调用 auth.login/profile/业务，失败持续', async (_l, probe) => {
    const { wx, cloud, calls } = boot({ build: TEST_BUILD, envVersion: 'develop', probe });
    cloud.init();
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toBeInstanceOf(Error);
    await expect(cloud.callFunction('auth', 'auth.profile')).rejects.toBeInstanceOf(Error);
    await expect(cloud.uploadFile('guidance/a.jpg', '/tmp/a.jpg')).rejects.toBeInstanceOf(Error);
    expect(calls.map((c) => c.data.action)).toEqual(['config.environmentInfo']);
    expect(wx.cloud.uploadFile).not.toHaveBeenCalled();
    expect(wx.reLaunch).not.toHaveBeenCalled();
  });

  test('缺少字段同样拒绝', async () => {
    const reply = probeReply(TEST_BUILD);
    delete reply.result.data.sourceVersion;
    const { cloud, calls } = boot({ build: TEST_BUILD, envVersion: 'develop', probe: reply });
    cloud.init();
    await expect(cloud.callFunction('task', 'task.list')).rejects.toBeInstanceOf(Error);
    expect(calls).toHaveLength(1);
  });
});

describe('V004 篡改与旁路', () => {
  test('页面参数、缓存、调用方 env 字段都不能改变目标', async () => {
    const { wx, cloud } = boot({ build: TEST_BUILD, envVersion: 'develop' });
    cloud.init();
    await cloud.callFunction('task', 'task.list', {
      env: 'env-fake-prod-b2',
      config: { env: 'env-fake-prod-b2' }
    });
    await cloud.uploadFile('guidance/a.jpg', '/tmp/a.jpg');
    for (const [args] of wx.cloud.callFunction.mock.calls) {
      expect(args.config).toEqual({ env: TEST_BUILD.targetEnvId });
    }
    expect(wx.cloud.uploadFile.mock.calls[0][0].config).toEqual({ env: TEST_BUILD.targetEnvId });
    expect(wx.getStorageSync).not.toHaveBeenCalled();
    expect(wx.getLaunchOptionsSync).not.toHaveBeenCalled();
  });

  test('环境上下文启动后锁定且冻结，重复初始化不改变', () => {
    const { cloud } = boot({ build: TEST_BUILD, envVersion: 'develop' });
    const ctx = cloud.init();
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(cloud.init()).toBe(ctx);
    expect(() => {
      'use strict';
      ctx.targetEnvId = 'env-fake-prod-b2';
    }).toThrow();
  });

  test('Test/Production 永不使用离线适配器', async () => {
    const adapter = { callFunction: jest.fn(), uploadFile: jest.fn() };
    const { cloud } = boot({ build: TEST_BUILD, envVersion: 'develop', adapter });
    cloud.init();
    await cloud.callFunction('task', 'task.list');
    expect(adapter.callFunction).not.toHaveBeenCalled();
  });

  const CLIENT_BYPASS = /wx\s*\.\s*cloud\b|wx\s*\[\s*['"`]cloud|\bcloud\s*\.\s*init\b/;

  test.each([
    'wx.cloud.callFunction({ name: "task" })',
    'wx.cloud.uploadFile({ cloudPath, filePath })',
    "wx['cloud'].database()",
    'wx . cloud . init({ env })',
    'const cloud = wx.cloud; cloud.init({})'
  ])('扫描规则能识别旁路写法：%s', (sample) => {
    expect(CLIENT_BYPASS.test(sample)).toBe(true);
  });

  test('源码扫描：wx.cloud / cloud.init 只出现在封装层 services/cloud.js', () => {
    const offenders = [];
    const pattern = CLIENT_BYPASS;
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'miniprogram_npm' && entry.name !== 'node_modules') walk(full);
        } else if (/\.(js|ts|wxs)$/.test(entry.name)) {
          const rel = path.relative(ROOT, full).split(path.sep).join('/');
          if (rel !== 'services/cloud.js' && pattern.test(fs.readFileSync(full, 'utf8'))) {
            offenders.push(rel);
          }
        }
      }
    })(ROOT);
    expect(offenders).toEqual([]);
  });

  test('源码扫描：服务端只有 _shared/db.js 初始化 SDK', () => {
    const fnRoot = path.join(ROOT, '..', 'cloudfunctions');
    const offenders = [];
    const pattern = /\bcloud\s*\.\s*init\b|require\(\s*['"]wx-server-sdk['"]\s*\)/;
    (function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          // shared/ 是 _shared 的同步副本，由 sync-shared 一致性检查覆盖。
          if (!['node_modules', 'shared'].includes(entry.name)) walk(full);
        } else if (entry.name.endsWith('.js')) {
          const rel = path.relative(fnRoot, full).split(path.sep).join('/');
          if (rel !== '_shared/db.js' && pattern.test(fs.readFileSync(full, 'utf8'))) {
            offenders.push(rel);
          }
        }
      }
    })(fnRoot);
    expect(offenders).toEqual([]);
  });
});
