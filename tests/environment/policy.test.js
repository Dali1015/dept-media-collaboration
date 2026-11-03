/**
 * 006 T004：失败关闭、零云调用与禁止 Production 写入（ENV-001/004/007/012；V002、V009）。
 * 只断言“拒绝发生且发生在任何客户端构造之前”，不依赖候选错误码字符串（待确认）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const policy = require('../../scripts/environment-policy');
const { registry } = require('../helpers/environment');

function mockAdapter() {
  const calls = [];
  return {
    calls,
    createClient: jest.fn(async (target) => {
      calls.push(target);
      return { target, write: jest.fn() };
    })
  };
}

test('合成登记通过校验并被冻结，Test 与 Production ID 不同', () => {
  const reg = policy.validateRegistry(registry());
  expect(Object.isFrozen(reg.profiles.test)).toBe(true);
  expect(reg.profiles.test.cloudEnvId).not.toBe(reg.profiles.production.cloudEnvId);
  expect(policy.FUNCTION_NAMES).toHaveLength(13);
  expect(policy.FUNCTION_NAMES).not.toContain('_shared');
});

test.each([
  ['空值', ''],
  ['空白', '   '],
  ['首尾空白', ' env-test-a1 '],
  ['undefined', undefined],
  ['null', null],
  ['your-env-id', 'your-env-id'],
  ['xxx', 'xxx'],
  ['含 xxx', 'env-xxx-01'],
  ['TODO', 'TODO'],
  ['尖括号模板', '<TEST_CLOUD_ENV_ID>'],
  ['placeholder', 'placeholder-env']
])('V002：Test cloudEnvId 为%s时拒绝', (_label, value) => {
  const reg = registry();
  reg.profiles.test.cloudEnvId = value;
  expect(() => policy.validateRegistry(reg)).toThrow(policy.EnvPolicyError);
});

test('V002：Test 与 Production 相同 ID、存储重叠或缺资源归属时拒绝', () => {
  const same = registry();
  same.profiles.test.cloudEnvId = same.profiles.production.cloudEnvId;
  expect(() => policy.validateRegistry(same)).toThrow(policy.EnvPolicyError);
  const overlap = registry();
  overlap.profiles.test.storageResourceIds = overlap.profiles.production.storageResourceIds;
  expect(() => policy.validateRegistry(overlap)).toThrow(policy.EnvPolicyError);
  const noEvidence = registry();
  delete noEvidence.profiles.production.ownershipEvidence;
  expect(() => policy.validateRegistry(noEvidence)).toThrow(policy.EnvPolicyError);
});

test('V002：development 不得配置云 ID；未知 profile、多余 profile、通道放宽均拒绝', () => {
  const dev = registry();
  dev.profiles.development.cloudEnvId = 'env-dev-1';
  expect(() => policy.validateRegistry(dev)).toThrow(policy.EnvPolicyError);
  const extra = registry();
  extra.profiles.staging = {};
  expect(() => policy.validateRegistry(extra)).toThrow(policy.EnvPolicyError);
  const channel = registry();
  channel.profiles.production.allowedChannels = ['release', 'trial', 'develop', 'preview'];
  expect(() => policy.validateRegistry(channel)).toThrow(policy.EnvPolicyError);
  const testRelease = registry();
  testRelease.profiles.test.allowedChannels = ['develop', 'trial', 'release'];
  expect(() => policy.validateRegistry(testRelease)).toThrow(policy.EnvPolicyError);
  const reordered = registry();
  reordered.profiles.production.allowedChannels = ['develop', 'release', 'trial'];
  expect(() => policy.validateRegistry(reordered)).not.toThrow();
});

test('登记里出现疑似秘密字段或凭据值时拒绝（ENV-018）', () => {
  const reg = registry();
  reg.profiles.test.appSecret = 'should-never-be-here';
  expect(() => policy.validateRegistry(reg)).toThrow(policy.EnvPolicyError);
  const ref = registry();
  ref.profiles.test.credentialReference = 'a value with spaces and = signs';
  expect(() => policy.validateRegistry(ref)).toThrow(policy.EnvPolicyError);
});

test('示例模板只含占位值，按原样使用必被拒绝；本地实际登记文件被 Git 忽略', () => {
  const root = path.join(__dirname, '..', '..');
  const example = JSON.parse(
    fs.readFileSync(path.join(root, 'config', 'environments.example.json'), 'utf8')
  );
  expect(() => policy.validateRegistry(example)).toThrow(policy.EnvPolicyError);
  expect(policy.findSecretKeys(example)).toEqual([]);
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  expect(ignore).toMatch(/^config\/environments\.local\.json$/m);
});

test('登记文件缺失或损坏时拒绝，不回落默认环境', () => {
  expect(() => policy.loadRegistry(path.join(os.tmpdir(), 'no-such-registry.json'))).toThrow(
    policy.EnvPolicyError
  );
  const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'env-reg-')), 'r.json');
  fs.writeFileSync(bad, '{not json');
  expect(() => policy.loadRegistry(bad)).toThrow(policy.EnvPolicyError);
  expect(() => policy.loadRegistry()).toThrow(policy.EnvPolicyError);
});

describe('guardCloudOperation：全部拒绝发生在构造客户端之前（零云调用）', () => {
  const reg = registry();
  const T = reg.profiles.test.cloudEnvId;
  const P = reg.profiles.production.cloudEnvId;
  const cases = [
    ['省略 profile', { targetEnvId: T }],
    ['development 目标', { profile: 'development', targetEnvId: T }],
    ['省略目标 ID', { profile: 'test' }],
    ['Test 模式指定 Production ID', { profile: 'test', targetEnvId: P }],
    ['未登记 ID', { profile: 'test', targetEnvId: 'env-unknown-9' }],
    ['缺少操作', { profile: 'test', targetEnvId: T, operation: null }],
    ['Production 写入无批准', { profile: 'production', targetEnvId: P }],
    [
      'Test 身份声明含 Production',
      { profile: 'test', targetEnvId: T, identity: { profile: 'test', allowedEnvIds: [T, P] } }
    ],
    [
      'Test 身份指向 Production',
      { profile: 'test', targetEnvId: T, identity: { profile: 'test', allowedEnvIds: [P] } }
    ],
    [
      '通配身份',
      {
        profile: 'test',
        targetEnvId: T,
        identity: { profile: 'test', allowedEnvIds: [T], allowAll: true }
      }
    ]
  ];
  test.each(cases)('%s → 拒绝', async (_label, input) => {
    const adapter = mockAdapter();
    await expect(
      policy.guardCloudOperation(
        Object.assign({ registry: reg, operation: { name: 'deploy', write: true } }, input, {
          createClient: adapter.createClient
        })
      )
    ).rejects.toBeInstanceOf(policy.EnvPolicyError);
    expect(adapter.createClient).toHaveBeenCalledTimes(0);
  });

  test('登记为 pending 时即使目标一致也拒绝', async () => {
    const pending = registry();
    pending.profiles.test.verificationState = 'pending';
    const adapter = mockAdapter();
    await expect(
      policy.guardCloudOperation({
        registry: pending,
        profile: 'test',
        targetEnvId: pending.profiles.test.cloudEnvId,
        operation: { name: 'deploy', write: true },
        createClient: adapter.createClient
      })
    ).rejects.toBeInstanceOf(policy.EnvPolicyError);
    expect(adapter.calls).toHaveLength(0);
  });

  test('未显式注入客户端工厂时拒绝，不会自行加载 SDK', async () => {
    await expect(
      policy.guardCloudOperation({ registry: reg, profile: 'test', targetEnvId: T, operation: {} })
    ).rejects.toBeInstanceOf(policy.EnvPolicyError);
  });

  test('Production 写入批准检查失败时拒绝，客户端零构造', async () => {
    const adapter = mockAdapter();
    const approvalCheck = jest.fn(async () => {
      throw new policy.EnvPolicyError('X', 'approval mismatch');
    });
    await expect(
      policy.guardCloudOperation({
        registry: reg,
        profile: 'production',
        targetEnvId: P,
        operation: { name: 'deploy', write: true },
        approvalCheck,
        createClient: adapter.createClient
      })
    ).rejects.toThrow('approval mismatch');
    expect(approvalCheck).toHaveBeenCalledTimes(1);
    expect(adapter.calls).toHaveLength(0);
  });

  test('全部校验通过的 Test 操作才构造（模拟）客户端，且目标即登记 ID', async () => {
    const adapter = mockAdapter();
    await policy.guardCloudOperation({
      registry: reg,
      profile: 'test',
      targetEnvId: T,
      identity: { profile: 'test', allowedEnvIds: [T] },
      operation: { name: 'deploy', write: true },
      createClient: adapter.createClient
    });
    expect(adapter.calls).toEqual([{ profile: 'test', targetEnvId: T }]);
  });
});

test('ADR-009 通道（Nywa 11-03 简化）：Test 仅 develop/trial，Production 接受三种版本，其余拒绝', () => {
  expect(() => policy.assertChannel('test', 'develop')).not.toThrow();
  expect(() => policy.assertChannel('test', 'trial')).not.toThrow();
  for (const v of ['release', 'trial', 'develop']) {
    expect(() => policy.assertChannel('production', v)).not.toThrow();
  }
  for (const [p, v] of [
    ['test', 'release'],
    ['production', ''],
    ['production', 'preview'],
    ['development', 'develop'],
    ['production', undefined]
  ]) {
    expect(() => policy.assertChannel(p, v)).toThrow(policy.EnvPolicyError);
  }
});

test('策略模块不加载任何云 SDK、管理端或子进程模块', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'scripts', 'environment-policy.js'),
    'utf8'
  );
  expect(src).not.toMatch(/require\(['"](wx-server-sdk|@cloudbase\/[^'"]+|child_process)['"]\)/);
});
