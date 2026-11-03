/**
 * 环境标识页脚组件（PM 11-03 第四轮）：显示构建目标的 profile 和环境 ID，
 * 数据只来自启动时锁定的上下文，不发起任何云端调用。全部为内存模拟。
 */
const path = require('path');
const { PROD_BUILD, TEST_BUILD, ROOT } = require('../helpers/miniprogram-env');

const COMPONENT = path.join(ROOT, 'components', 'env-footer', 'index.js');
const BUILD_TARGET = path.join(ROOT, 'utils', 'build-target.js');

function mount(build, envVersion) {
  let definition;
  let mod;
  const wx = {
    getAccountInfoSync: jest.fn(() => ({ miniProgram: { envVersion: envVersion || '' } })),
    getStorageSync: jest.fn(() => 'env-from-storage'),
    cloud: { init: jest.fn(), callFunction: jest.fn(), uploadFile: jest.fn() }
  };
  global.wx = wx;
  global.Component = (d) => {
    definition = d;
  };
  jest.isolateModules(() => {
    jest.doMock(BUILD_TARGET, () => build);
    mod = require(COMPONENT);
  });
  const instance = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) {
      Object.assign(this.data, patch);
    }
  };
  definition.lifetimes.attached.call(instance);
  return { instance, wx, mod };
}

afterEach(() => {
  delete global.Component;
});

test('Production 构建显示「正式环境 · 环境 ID」，且不调用云能力', () => {
  const { instance, wx } = mount(PROD_BUILD, 'release');
  expect(instance.data.text).toBe('正式环境 · ' + PROD_BUILD.targetEnvId);
  expect(wx.cloud.callFunction).not.toHaveBeenCalled();
  expect(wx.cloud.init).not.toHaveBeenCalled();
  expect(wx.cloud.uploadFile).not.toHaveBeenCalled();
});

test('体验版/开发版通道同样显示锁定的 Production 环境 ID', () => {
  for (const channel of ['trial', 'develop']) {
    const { instance } = mount(PROD_BUILD, channel);
    expect(instance.data.text).toBe('正式环境 · ' + PROD_BUILD.targetEnvId);
  }
});

test('Test 构建显示 test 和其环境 ID', () => {
  const { instance } = mount(TEST_BUILD, 'develop');
  expect(instance.data.text).toBe('环境 test · ' + TEST_BUILD.targetEnvId);
});

test('Development 离线构建无环境 ID，显示「离线」', () => {
  const dev = {
    profile: 'development',
    targetEnvId: '',
    sourceVersion: '',
    resourceInventoryHash: ''
  };
  const { instance } = mount(dev, '');
  expect(instance.data.text).toBe('环境 development · 离线');
});

test('配置无效（通道不符）时不显示构建里的 ID，显示「未配置」', () => {
  const { instance } = mount(TEST_BUILD, 'release');
  expect(instance.data.text).toBe('环境 test · 未配置');
});

test('不读取缓存或页面参数中的 env', () => {
  const { instance, wx } = mount(PROD_BUILD, 'release');
  expect(instance.data.text).not.toContain('env-from-storage');
  expect(wx.getStorageSync).not.toHaveBeenCalled();
});

test('组件源码不含 wx.cloud 调用和硬编码环境 ID', () => {
  const fs = require('fs');
  const source = fs.readFileSync(COMPONENT, 'utf8');
  expect(source).not.toMatch(/wx\.cloud|callFunction|services\/cloud/);
  expect(source).not.toMatch(/dept-media|d063585/);
  const wxss = fs.readFileSync(path.join(path.dirname(COMPONENT), 'index.wxss'), 'utf8');
  expect(wxss).toMatch(/\.env-footer\s*\{/);
});

test('Production 配置无效（通道读取不到）时显示「正式环境 · 未配置」', () => {
  const { instance } = mount(PROD_BUILD, '');
  expect(instance.data.text).toBe('正式环境 · 未配置');
});

test('页脚文字中的环境 ID 随构建目标变化（不硬编码）', () => {
  const other = Object.assign({}, PROD_BUILD, { targetEnvId: 'env-fake-prod-zz9' });
  const { instance } = mount(other, 'release');
  expect(instance.data.text).toBe('正式环境 · env-fake-prod-zz9');
});
