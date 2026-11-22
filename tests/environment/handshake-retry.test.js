/**
 * F3（PM 11-03）：握手调用本身失败（网络超时/传输失败）不算环境校验失败——
 * 返回独立错误码 ENV_NETWORK_ERROR、允许重试、不报 ENV_TARGET_MISMATCH；
 * 握手确实返回不一致时仍在本进程内永久拒绝。登录页「刷新登录状态」可真正恢复。全部内存模拟。
 */
const path = require('path');
const { boot, probeReply, PROD_BUILD, ROOT } = require('../helpers/miniprogram-env');

const timeout = () => Promise.reject(new Error('cloud.callFunction:fail timeout'));

function flaky(failures, build) {
  let n = 0;
  return () => (n++ < failures ? timeout() : probeReply(build));
}

describe('services/cloud 握手', () => {
  test('首次超时 → ENV_NETWORK_ERROR；重试重新握手并成功，随后业务正常', async () => {
    const { cloud, calls } = boot({
      build: PROD_BUILD,
      envVersion: 'trial',
      probe: flaky(1, PROD_BUILD)
    });
    cloud.init();
    const first = cloud.callFunction('auth', 'auth.login');
    await expect(first).rejects.toMatchObject({ code: 'ENV_NETWORK_ERROR', retryable: true });
    await expect(cloud.callFunction('auth', 'auth.login')).resolves.toEqual({ done: true });
    await expect(cloud.callFunction('task', 'task.list')).resolves.toEqual({ done: true });
    expect(calls.map((c) => c.data.action)).toEqual([
      'config.environmentInfo',
      'config.environmentInfo',
      'auth.login',
      'task.list'
    ]);
  });

  test('连续多次超时每次都重新尝试，都不报 ENV_TARGET_MISMATCH', async () => {
    const { cloud, calls } = boot({ build: PROD_BUILD, envVersion: 'release', probe: timeout });
    cloud.init();
    for (let i = 0; i < 3; i++) {
      await expect(cloud.callFunction('auth', 'auth.login')).rejects.toMatchObject({
        code: 'ENV_NETWORK_ERROR'
      });
    }
    expect(calls.filter((c) => c.data.action === 'config.environmentInfo')).toHaveLength(3);
    expect(calls.some((c) => c.data.action === 'auth.login')).toBe(false);
  });

  test('同一时刻的并发调用共用一次握手；失败后两者都得到网络错误', async () => {
    const { cloud, calls } = boot({ build: PROD_BUILD, envVersion: 'release', probe: timeout });
    cloud.init();
    const results = await Promise.allSettled([
      cloud.callFunction('auth', 'auth.login'),
      cloud.callFunction('auth', 'auth.profile')
    ]);
    expect(results.map((r) => r.reason.code)).toEqual(['ENV_NETWORK_ERROR', 'ENV_NETWORK_ERROR']);
    expect(calls).toHaveLength(1);
  });

  test('握手返回不一致仍永久拒绝（ENV_TARGET_MISMATCH），之后不再握手', async () => {
    const { cloud, calls } = boot({
      build: PROD_BUILD,
      envVersion: 'release',
      probe: probeReply(PROD_BUILD, { actualEnvId: 'env-other' })
    });
    cloud.init();
    for (let i = 0; i < 2; i++) {
      await expect(cloud.callFunction('auth', 'auth.login')).rejects.toMatchObject({
        code: 'ENV_TARGET_MISMATCH'
      });
    }
    expect(calls).toHaveLength(1);
  });

  test('先超时、重试时返回不一致：转为永久拒绝', async () => {
    let n = 0;
    const { cloud, calls } = boot({
      build: PROD_BUILD,
      envVersion: 'release',
      probe: () => (n++ === 0 ? timeout() : probeReply(PROD_BUILD, { sourceVersion: 'x' }))
    });
    cloud.init();
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toMatchObject({
      code: 'ENV_NETWORK_ERROR'
    });
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toMatchObject({
      code: 'ENV_TARGET_MISMATCH'
    });
    await expect(cloud.callFunction('auth', 'auth.login')).rejects.toMatchObject({
      code: 'ENV_TARGET_MISMATCH'
    });
    expect(calls).toHaveLength(2);
  });

  test('上传文件同样受益：握手超时后可重试上传', async () => {
    const { wx, cloud } = boot({
      build: PROD_BUILD,
      envVersion: 'release',
      probe: flaky(1, PROD_BUILD)
    });
    cloud.init();
    await expect(cloud.uploadFile('a.jpg', '/tmp/a.jpg')).rejects.toMatchObject({
      code: 'ENV_NETWORK_ERROR'
    });
    await expect(cloud.uploadFile('a.jpg', '/tmp/a.jpg')).resolves.toBe('cloud://fake/file.jpg');
    expect(wx.cloud.uploadFile).toHaveBeenCalledTimes(1);
  });
});

describe('登录页「刷新登录状态」', () => {
  function openLogin(probe, build = PROD_BUILD) {
    let page;
    const env = boot({ build, envVersion: 'develop', probe });
    env.wx.cloud.callFunction.mockImplementation(async (args) => {
      env.calls.push(args);
      if (args.data.action === 'config.environmentInfo') return probe(args);
      return { result: { ok: true, data: { bound: false, application: null } } };
    });
    Object.assign(env.wx, { showToast: jest.fn(), switchTab: jest.fn() });
    global.Page = (definition) => {
      page = definition;
    };
    jest.isolateModules(() => {
      jest.doMock(path.join(ROOT, 'utils', 'build-target.js'), () => build);
      require(path.join(ROOT, 'services', 'cloud.js')).init();
      require(path.join(ROOT, 'pages', 'login', 'login.js'));
    });
    page.data = JSON.parse(JSON.stringify(page.data));
    page.setData = (patch) => Object.assign(page.data, patch);
    return { page, env };
  }

  test('首次超时显示网络问题；点刷新后恢复正常，不显示环境不一致', async () => {
    const { page, env } = openLogin(flaky(1, PROD_BUILD));
    await page.onShow();
    expect(page.data.errorMessage).toContain('网络');
    expect(page.data.errorMessage).not.toContain('环境');
    await page.onRefresh();
    expect(page.data.errorMessage).toBe('');
    expect(env.calls.map((c) => c.data.action)).toEqual([
      'config.environmentInfo',
      'config.environmentInfo',
      'auth.login'
    ]);
  });

  test('环境确实不一致时提示重新进入/联系管理员，而不是网络问题', async () => {
    const { page } = openLogin(() => probeReply(PROD_BUILD, { actualEnvId: 'env-other' }));
    await page.onShow();
    expect(page.data.errorMessage).toContain('运行环境');
    expect(page.data.errorMessage).not.toContain('网络');
  });

  test('源码离线且无适配器时解释运行目录问题，刷新仍不调用云端', async () => {
    const { page, env } = openLogin(null, {
      profile: 'development',
      targetEnvId: '',
      sourceVersion: '',
      resourceInventoryHash: ''
    });
    await page.onShow();
    expect(page.data.errorMessage).toContain('离线开发模式');
    expect(page.data.errorMessage).toContain('构建产物');
    expect(page.data.errorMessage).not.toContain('运行环境校验未通过');
    await page.onRefresh();
    expect(env.wx.cloud.init).not.toHaveBeenCalled();
    expect(env.wx.cloud.callFunction).not.toHaveBeenCalled();
  });
});
