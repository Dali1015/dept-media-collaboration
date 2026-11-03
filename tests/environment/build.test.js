/**
 * 006 T011：固定产物构建与校验（V008；ENV-006/018）。全部在临时目录离线进行。
 * 只断言拒绝（EnvPolicyError），不断言候选错误码字符串。
 */
const fs = require('fs');
const path = require('path');
const { registry } = require('../helpers/environment');
const { tempSource, cleanupTemp } = require('../helpers/artifact');
const { buildArtifact, verifyArtifact } = require('../../scripts/build-environment');
const { syncShared } = require('../../scripts/sync-shared');
const { EnvPolicyError, FUNCTION_NAMES } = require('../../scripts/environment-policy');

afterAll(cleanupTemp);

function build(root, overrides) {
  return buildArtifact(
    Object.assign(
      {
        root,
        profile: 'test',
        releaseId: 'r-0001',
        sourceVersion: 'src-fake-0001',
        registry: registry()
      },
      overrides || {}
    )
  );
}

function expectRejected(fn) {
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(EnvPolicyError);
  return error;
}

describe('构建成功的固定产物', () => {
  let root;
  let result;
  beforeAll(() => {
    root = tempSource();
    result = build(root);
  });

  test('位于 build/<profile>/<releaseId>/，含 13 个函数与全量共享文件', () => {
    expect(result.outDir).toBe(path.join(root, 'build', 'test', 'r-0001'));
    expect(fs.readdirSync(path.join(result.outDir, 'cloudfunctions')).sort()).toEqual(
      FUNCTION_NAMES.slice()
    );
    const sharedSrc = fs
      .readdirSync(path.join(root, 'cloudfunctions', '_shared'))
      .filter((f) => f.endsWith('.js'));
    for (const fn of FUNCTION_NAMES) {
      const list = fs.readdirSync(path.join(result.outDir, 'cloudfunctions', fn, 'shared')).sort();
      expect(list).toEqual(sharedSrc.concat('build-target.json').sort());
    }
    expect(fs.existsSync(path.join(result.outDir, 'cloudfunctions', '_shared'))).toBe(false);
  });

  test('前端与服务端构建目标一致，且来自登记的 Test 目标', () => {
    const fe = require(path.join(result.outDir, 'miniprogram', 'utils', 'build-target.js'));
    const be = JSON.parse(
      fs.readFileSync(
        path.join(result.outDir, 'cloudfunctions', 'auth', 'shared', 'build-target.json'),
        'utf8'
      )
    );
    expect(fe).toEqual(be);
    expect(fe.profile).toBe('test');
    expect(fe.targetEnvId).toBe('env-fake-test-a1');
    expect(result.manifest.resourceInventoryHash).toBe(fe.resourceInventoryHash);
  });

  test('清单含每个文件哈希、manifestHash 与 artifactHash，可复核', () => {
    expect(Object.keys(result.manifest.files).length).toBeGreaterThan(100);
    expect(result.manifest.artifactHash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyArtifact(result.outDir).artifactHash).toBe(result.manifest.artifactHash);
  });

  test('同一 releaseId 不可覆盖（不可变候选）', () => {
    expectRejected(() => build(root));
  });

  test('产物文件被改动 → 校验拒绝', () => {
    const other = build(root, { releaseId: 'r-tamper' });
    fs.appendFileSync(path.join(other.outDir, 'cloudfunctions', 'task', 'logic.js'), '\n// x');
    expectRejected(() => verifyArtifact(other.outDir));
  });

  test('构建目标被改为另一环境 → 校验拒绝', () => {
    const other = build(root, { releaseId: 'r-target' });
    const bt = path.join(other.outDir, 'cloudfunctions', 'config', 'shared', 'build-target.json');
    const t = JSON.parse(fs.readFileSync(bt, 'utf8'));
    t.targetEnvId = 'env-fake-prod-b2';
    fs.writeFileSync(bt, JSON.stringify(t));
    expectRejected(() => verifyArtifact(other.outDir));
  });

  test('清单被改动（配置哈希不一致）→ 校验拒绝', () => {
    const other = build(root, { releaseId: 'r-manifest' });
    const mf = path.join(other.outDir, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    m.resourceInventoryHash = 'f'.repeat(64);
    fs.writeFileSync(mf, JSON.stringify(m));
    expectRejected(() => verifyArtifact(other.outDir));
  });

  test('产物中残留额外 shared 文件 → 校验拒绝', () => {
    const other = build(root, { releaseId: 'r-residue' });
    fs.writeFileSync(path.join(other.outDir, 'cloudfunctions', 'stat', 'shared', 'old.js'), '1');
    expectRejected(() => verifyArtifact(other.outDir));
  });
});

describe('构建前拒绝', () => {
  test('13 函数缺失一个 → 拒绝且不生成目录', () => {
    const root = tempSource();
    fs.rmSync(path.join(root, 'cloudfunctions', 'notify'), { recursive: true });
    expect(() => build(root)).toThrow();
    expect(fs.existsSync(path.join(root, 'build'))).toBe(false);
  });

  test('出现未登记的第 14 个函数目录 → 拒绝', () => {
    const root = tempSource();
    fs.mkdirSync(path.join(root, 'cloudfunctions', 'extra'));
    fs.writeFileSync(path.join(root, 'cloudfunctions', 'extra', 'index.js'), '');
    expect(() => build(root)).toThrow();
  });

  test.each([
    ['miniprogram/project.private.config.json', '{}'],
    ['cloudfunctions/auth/.env', 'A=1'],
    ['cloudfunctions/task/.env.local', 'A=1'],
    ['miniprogram/.env.production', 'A=1']
  ])('私人配置文件 %s 混入 → 拒绝', (rel, content) => {
    const root = tempSource();
    fs.writeFileSync(path.join(root, rel), content);
    const e = expectRejected(() => build(root));
    expect(e.details.join('\n')).toContain(path.basename(rel));
    expect(fs.existsSync(path.join(root, 'build'))).toBe(false);
  });

  test.each([
    ['AppSecret 字面值', "const appSecret = 'fakefakefake123';"],
    ['部署 token 字面值', "module.exports = { BOOTSTRAP_TOKEN: 'abcd1234' };"],
    ['私钥', '-----BEGIN RSA PRIVATE KEY-----'],
    ['云 API 密钥形态', 'const id = "AKIDfakefakefakefake1";']
  ])('内容关键字扫描：%s → 拒绝且不输出命中值', (_l, content) => {
    const root = tempSource();
    fs.writeFileSync(path.join(root, 'miniprogram', 'utils', 'leak.js'), content);
    const e = expectRejected(() => build(root));
    expect(JSON.stringify(e.details)).not.toContain('fakefake');
  });

  test.each([
    ['development 用途', { profile: 'development' }],
    ['缺 releaseId', { releaseId: '' }],
    ['占位 releaseId', { releaseId: 'TODO' }],
    ['缺源版本', { sourceVersion: undefined }],
    ['登记为占位模板', { registry: require('../../config/environments.example.json') }]
  ])('%s → 拒绝', (_l, overrides) => {
    const root = tempSource();
    expectRejected(() => build(root, overrides));
  });

  test('登记未核实（pending）→ 拒绝', () => {
    const root = tempSource();
    const reg = registry();
    reg.profiles.test.verificationState = 'pending';
    expectRejected(() => build(root, { registry: reg }));
  });

  test('资源清单含秘密字段 → 拒绝', () => {
    const root = tempSource();
    const file = path.join(root, 'infrastructure', 'cloud-resources.json');
    const inv = JSON.parse(fs.readFileSync(file, 'utf8'));
    inv.apiKey = 'x';
    fs.writeFileSync(file, JSON.stringify(inv));
    expectRejected(() => build(root));
  });
});

describe('sync-shared 固定名单与残留清理', () => {
  test('清除 shared/ 中 _shared 已不存在的残留文件', () => {
    const root = tempSource();
    const stale = path.join(root, 'cloudfunctions', 'auth', 'shared');
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, 'removed-module.js'), '1');
    const res = syncShared({ root, log: () => {} });
    expect(fs.existsSync(path.join(stale, 'removed-module.js'))).toBe(false);
    expect(fs.readdirSync(stale).sort()).toEqual(res.files);
    expect(res.functions).toEqual(FUNCTION_NAMES.slice());
  });

  test('缺少函数入口时失败', () => {
    const root = tempSource();
    fs.rmSync(path.join(root, 'cloudfunctions', 'close', 'index.js'));
    expect(() => syncShared({ root, log: () => {} })).toThrow();
  });

  test('构建/部署脚本不加载 SDK、CLI 或子进程', () => {
    for (const f of ['build-environment.js', 'deploy-guard.js', 'sync-shared.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', f), 'utf8');
      expect(src).not.toMatch(
        /require\(['"](wx-server-sdk|@cloudbase\/[^'"]+|child_process|tcb-admin-node)['"]\)/
      );
    }
  });
});
