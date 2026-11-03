/**
 * PM 11-03：build:prod 在产物根自动生成 project.config.json。
 * AppID 只取本机仓库根 project.config.json（不读 project.private.config.json），
 * 并须与登记的 production.appId 一致；生成文件计入 manifest，篡改可被 verifyArtifact 发现。
 */
const fs = require('fs');
const path = require('path');
const policy = require('../../scripts/environment-policy');
const { registry } = require('../helpers/environment');
const { tempSource, cleanupTemp } = require('../helpers/artifact');
const { verifyArtifact } = require('../../scripts/build-environment');
const { buildProd } = require('../../scripts/build-prod');

afterAll(cleanupTemp);

const COMMIT = 'fa1ce0de000102030405060708090a0b0c0d0e0f';
const cleanGit = (args) => (args[0] === 'rev-parse' ? COMMIT : '');
let seq = 0;

function prodOnly() {
  const reg = registry();
  delete reg.profiles.test;
  return reg;
}

function localConfig(root, appid, extra) {
  const cfg = Object.assign(
    {
      miniprogramRoot: 'src/',
      cloudfunctionRoot: 'fns/',
      compileType: 'miniprogram',
      appid,
      projectname: 'dept-media-collaboration',
      libVersion: '2.32.3',
      setting: { es6: true, urlCheck: true },
      condition: {}
    },
    extra || {}
  );
  fs.writeFileSync(path.join(root, 'project.config.json'), JSON.stringify(cfg, null, 2));
}

function build(root, reg) {
  seq += 1;
  return buildProd({ root, registry: reg || prodOnly(), git: cleanGit, releaseId: 'pc-' + seq });
}

function expectRejected(fn, re) {
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(policy.EnvPolicyError);
  if (re) expect(error.message).toMatch(re);
  return error;
}

test('产物根生成 project.config.json：AppID 取本机配置，目录指向产物内 miniprogram/ 与 cloudfunctions/', () => {
  const root = tempSource();
  localConfig(root, 'wx-fake-app-prod');
  const { outDir, manifest } = build(root);
  const cfg = JSON.parse(fs.readFileSync(path.join(outDir, 'project.config.json'), 'utf8'));
  expect(cfg).toMatchObject({
    appid: 'wx-fake-app-prod',
    miniprogramRoot: 'miniprogram/',
    cloudfunctionRoot: 'cloudfunctions/',
    compileType: 'miniprogram',
    projectname: 'dept-media-collaboration',
    libVersion: '2.32.3'
  });
  expect(manifest.files['project.config.json']).toBeDefined();
  expect(() => verifyArtifact(outDir)).not.toThrow();
});

test('只复制白名单字段，本机其他字段不进入产物', () => {
  const root = tempSource();
  localConfig(root, 'wx-fake-app-prod', { packOptions: { ignore: [] }, cloudbaseRoot: 'x/' });
  const { outDir } = build(root);
  const cfg = JSON.parse(fs.readFileSync(path.join(outDir, 'project.config.json'), 'utf8'));
  expect(Object.keys(cfg).sort()).toEqual(
    [
      'appid',
      'cloudfunctionRoot',
      'compileType',
      'condition',
      'libVersion',
      'miniprogramRoot',
      'projectname',
      'setting'
    ].sort()
  );
});

test('不读取 project.private.config.json', () => {
  const root = tempSource();
  localConfig(root, 'wx-fake-app-prod');
  const privateFile = path.join(root, 'project.private.config.json');
  fs.writeFileSync(privateFile, JSON.stringify({ appid: 'wx-private-should-not-leak' }));
  const spy = jest.spyOn(fs, 'readFileSync');
  try {
    const { outDir } = build(root);
    const read = spy.mock.calls.map((c) => String(c[0]));
    expect(read.some((p) => /project\.private\.config\.json$/.test(p))).toBe(false);
    expect(fs.readFileSync(path.join(outDir, 'project.config.json'), 'utf8')).not.toMatch(
      /private-should-not-leak/
    );
    expect(fs.existsSync(path.join(outDir, 'project.private.config.json'))).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

test('本机 project.config.json 缺失时拒绝，不留产物目录', () => {
  const root = tempSource();
  expectRejected(() => build(root), /project\.config\.json/);
  expect(fs.existsSync(path.join(root, 'build', 'production'))).toBe(false);
});

test('本机 AppID 为 touristappid 或空时拒绝', () => {
  for (const appid of ['touristappid', '']) {
    const root = tempSource();
    localConfig(root, appid);
    expectRejected(() => build(root), /appid/i);
    expect(fs.existsSync(path.join(root, 'build', 'production'))).toBe(false);
  }
});

test('本机 AppID 与登记 production.appId 不一致时拒绝', () => {
  const root = tempSource();
  localConfig(root, 'wx-fake-app-other');
  expectRejected(() => build(root), /appid/i);
  expect(fs.existsSync(path.join(root, 'build', 'production'))).toBe(false);
});

test('产物中的 project.config.json 被改动后 verifyArtifact 报哈希不符', () => {
  const root = tempSource();
  localConfig(root, 'wx-fake-app-prod');
  const { outDir } = build(root);
  const file = path.join(outDir, 'project.config.json');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('wx-fake-app-prod', 'wx-other'));
  const err = expectRejected(() => verifyArtifact(outDir));
  expect(err.details).toContain('hash mismatch: project.config.json');
});
