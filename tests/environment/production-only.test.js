/**
 * PM 11-03 授权：允许只登记 Production（不建 Test）；缺陷 D3（"undefined"/"null"/"local" 各层一致无效）；
 * 缺陷 D4（npm run build:prod）。全部离线，临时目录，不调用任何云或 CLI。
 * 其他保护（占位值、verified、结构化批准、build-target.json）保持不变。
 */
const fs = require('fs');
const path = require('path');
const policy = require('../../scripts/environment-policy');
const { registry } = require('../helpers/environment');
const { tempSource, cleanupTemp } = require('../helpers/artifact');
const { buildArtifact } = require('../../scripts/build-environment');
const { buildProd, releaseIdFor } = require('../../scripts/build-prod');
const { resolveRuntime } = require('../../miniprogram/utils/config');
const { loadBuildTarget, matchesActual } = require('../../cloudfunctions/_shared/envGuard');

afterAll(cleanupTemp);

const COMMIT = 'fa1ce0de000102030405060708090a0b0c0d0e0f';

function prodOnly() {
  const reg = registry();
  delete reg.profiles.test;
  return reg;
}

function expectRejected(fn) {
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(policy.EnvPolicyError);
  return error;
}

describe('只登记 Production', () => {
  test('登记只含 development + production 时校验通过', () => {
    const reg = policy.validateRegistry(prodOnly());
    expect(reg.profiles.test).toBeUndefined();
    expect(reg.profiles.production.verificationState).toBe('verified');
  });

  test('Production 解析目标不再要求 Test 存在', () => {
    const reg = prodOnly();
    const { entry } = policy.resolveTarget(reg, 'production', reg.profiles.production.cloudEnvId);
    expect(entry.cloudEnvId).toBe(reg.profiles.production.cloudEnvId);
  });

  test('未登记 Test 时以 test 为目标被拒绝', () => {
    const reg = prodOnly();
    expectRejected(() => policy.resolveTarget(reg, 'test', 'env-test-a1'));
  });

  test('仍须登记 development 与 production；未知 profile 拒绝', () => {
    const noProd = registry();
    delete noProd.profiles.production;
    expectRejected(() => policy.validateRegistry(noProd));
    const noDev = prodOnly();
    delete noDev.profiles.development;
    expectRejected(() => policy.validateRegistry(noDev));
    const extra = prodOnly();
    extra.profiles.staging = Object.assign({}, extra.profiles.production);
    expectRejected(() => policy.validateRegistry(extra));
  });

  test('其他保护不放宽：Production 占位值、未 verified 仍拒绝', () => {
    const ph = prodOnly();
    ph.profiles.production.cloudEnvId = '<PRODUCTION_CLOUD_ENV_ID>';
    expectRejected(() => policy.validateRegistry(ph));
    const pending = prodOnly();
    pending.profiles.production.verificationState = 'pending';
    expectRejected(() =>
      policy.resolveTarget(pending, 'production', pending.profiles.production.cloudEnvId)
    );
  });

  test('Test 若登记仍完整校验：占位、与 Production 同 ID 均拒绝', () => {
    const ph = registry();
    ph.profiles.test.cloudEnvId = '<TEST_CLOUD_ENV_ID>';
    expectRejected(() => policy.validateRegistry(ph));
    const same = registry();
    same.profiles.test.cloudEnvId = same.profiles.production.cloudEnvId;
    expectRejected(() => policy.validateRegistry(same));
  });

  test('无 Test 登记时可构建 Production 产物，含 build-target.json', () => {
    const root = tempSource();
    const { outDir } = buildArtifact({
      root,
      profile: 'production',
      releaseId: 'p-0001',
      sourceVersion: COMMIT,
      registry: prodOnly()
    });
    const target = JSON.parse(
      fs.readFileSync(path.join(outDir, 'cloudfunctions', 'task', 'shared', 'build-target.json'))
    );
    expect(target.profile).toBe('production');
    expect(target.targetEnvId).toBe(prodOnly().profiles.production.cloudEnvId);
  });

  test('无 Test 登记且 Production 未 verified 时构建拒绝，不留产物目录', () => {
    const root = tempSource();
    const reg = prodOnly();
    reg.profiles.production.verificationState = 'pending';
    expectRejected(() =>
      buildArtifact({
        root,
        profile: 'production',
        releaseId: 'p-0002',
        sourceVersion: COMMIT,
        registry: reg
      })
    );
    expect(fs.existsSync(path.join(root, 'build', 'production', 'p-0002'))).toBe(false);
  });
});

describe('D3：字符串 "undefined"/"null"/"local" 在各层一致视为无效', () => {
  const BAD = ['undefined', 'null', 'local', 'unknown', 'NULL', ' Local '];

  test.each(BAD)('登记：Production cloudEnvId = %j 拒绝', (value) => {
    const reg = prodOnly();
    reg.profiles.production.cloudEnvId = value;
    expectRejected(() => policy.validateRegistry(reg));
  });

  test.each(['undefined', 'null', 'local'])('登记：appId = %j 拒绝', (value) => {
    const reg = prodOnly();
    reg.profiles.production.appId = value;
    expectRejected(() => policy.validateRegistry(reg));
  });

  test.each(BAD)('前端：构建目标 targetEnvId = %j 时启动拒绝', (value) => {
    const ctx = resolveRuntime(
      {
        profile: 'production',
        targetEnvId: value,
        sourceVersion: COMMIT,
        resourceInventoryHash: 'inv-hash-0001'
      },
      'release'
    );
    expect(ctx.ok).toBe(false);
    expect(ctx.reason).toBe('target');
  });

  test.each(BAD)('服务端：构建目标 targetEnvId = %j 视为无效（对照）', (value) => {
    const t = loadBuildTarget(() => ({
      profile: 'production',
      targetEnvId: value,
      sourceVersion: COMMIT,
      resourceInventoryHash: 'inv-hash-0001'
    }));
    expect(t).toBeNull();
    expect(matchesActual({ targetEnvId: 'env-prod-b2' }, value)).toBe(false);
  });

  test('相似但合法的 ID 不受影响（如 localized-env-01）', () => {
    const reg = prodOnly();
    reg.profiles.production.cloudEnvId = 'localized-env-01';
    expect(() => policy.validateRegistry(reg)).not.toThrow();
    const ctx = resolveRuntime(
      {
        profile: 'production',
        targetEnvId: 'localized-env-01',
        sourceVersion: COMMIT,
        resourceInventoryHash: 'inv-hash-0001'
      },
      'release'
    );
    expect(ctx.ok).toBe(true);
  });
});

describe('D4：npm run build:prod', () => {
  const cleanGit = (args) => (args[0] === 'rev-parse' ? COMMIT : '');

  test('package.json 提供 build:prod 脚本', () => {
    const pkg = require('../../package.json');
    expect(pkg.scripts['build:prod']).toBe('node scripts/build-prod.js');
  });

  test('只登记 Production 且 verified、源码已提交时生成产物，sourceVersion = HEAD', () => {
    const root = tempSource();
    // PM 11-03：build:prod 需要本机 project.config.json（AppID 与登记一致）。
    fs.writeFileSync(
      path.join(root, 'project.config.json'),
      JSON.stringify({ appid: 'wx-fake-app-prod' })
    );
    const { outDir, manifest } = buildProd({
      root,
      registry: prodOnly(),
      git: cleanGit,
      now: new Date(2026, 10, 3, 9, 5, 7)
    });
    expect(outDir).toBe(path.join(root, 'build', 'production', 'prod-20261103-090507-fa1ce0de'));
    expect(manifest.sourceVersion).toBe(COMMIT);
    expect(fs.existsSync(path.join(outDir, 'miniprogram', 'utils', 'build-target.js'))).toBe(true);
  });

  test('Production 未 verified 时拒绝，且在读取 git 之前', () => {
    const reg = prodOnly();
    reg.profiles.production.verificationState = 'pending';
    const gitSpy = jest.fn(cleanGit);
    expectRejected(() => buildProd({ root: tempSource(), registry: reg, git: gitSpy }));
    expect(gitSpy).not.toHaveBeenCalled();
  });

  test('登记文件缺失时拒绝', () => {
    expectRejected(() =>
      buildProd({ root: tempSource(), registryFile: path.join(__dirname, 'no-such.json') })
    );
  });

  test('源码有未提交改动时拒绝，不生成产物', () => {
    const root = tempSource();
    const dirtyGit = (args) => (args[0] === 'rev-parse' ? COMMIT : ' M miniprogram/app.js');
    const err = expectRejected(() => buildProd({ root, registry: prodOnly(), git: dirtyGit }));
    expect(err.details).toEqual([' M miniprogram/app.js']);
    expect(fs.existsSync(path.join(root, 'build', 'production'))).toBe(false);
  });

  test('releaseId 由本地时间与短 commit 构成', () => {
    expect(releaseIdFor(COMMIT, new Date(2026, 0, 2, 3, 4, 5))).toBe(
      'prod-20260102-030405-fa1ce0de'
    );
  });
});

describe('R1：release.md 规定的登记写法可通过校验（不放宽凭据引用校验）', () => {
  test('credentialReference = devtools-login、ownershipEvidence =「Nywa 确认 + 日期」通过', () => {
    const reg = prodOnly();
    reg.profiles.production.credentialReference = 'devtools-login';
    reg.profiles.production.ownershipEvidence = 'Nywa 确认 2026-11-03';
    expect(() => policy.validateRegistry(reg)).not.toThrow();
  });

  test('中文凭据引用仍被拒绝', () => {
    const reg = prodOnly();
    reg.profiles.production.credentialReference = '开发者工具登录';
    const err = expectRejected(() => policy.validateRegistry(reg));
    expect(err.details.join('\n')).toMatch(/credentialReference/);
  });

  test('release.md 写明 devtools-login 与「Nywa 确认 + 日期」', () => {
    const doc = fs.readFileSync(
      path.join(__dirname, '../../specs/006-environment-isolation/release.md'),
      'utf8'
    );
    expect(doc).toMatch(/credentialReference`：只写 `devtools-login`/);
    expect(doc).toMatch(/Nywa 确认 \+ 日期/);
    expect(doc).not.toMatch(/开发者工具登录/);
  });
});
