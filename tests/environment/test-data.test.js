/**
 * 006 T017～T020：虚拟测试数据工具（V017/V018 离线部分；ENV-010/011，AC13～AC15）。
 * SDK / CLI / 子进程均被拦截并断言调用 0 次；适配器为 jest 模拟。不断言候选错误码字符串，
 * 只断言以 EnvPolicyError 拒绝且拒绝发生在任何数据读写之前。V019 的真实 Test 实测留给 T026。
 */
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { registry } = require('../helpers/environment');
const { tempDir, cleanupTemp } = require('../helpers/artifact');
const { EnvPolicyError } = require('../../scripts/environment-policy');

const FIXTURE_FILE = path.join(__dirname, '..', 'fixtures', 'environment', 'manifest.json');
const SCRIPT_FILE = path.join(__dirname, '..', '..', 'scripts', 'manage-test-data.js');
const TEST_ENV = 'env-fake-test-a1';
const PROD_ENV = 'env-fake-prod-b2';
const NOW = new Date('2026-11-03T08:00:00Z');
const RUN = '20261103-080000-ab12';
const RUN2 = '20261103-090000-cd34';
const RUN_OTHER = '20261102-120000-zz99';

const mockSdkLoads = jest.fn();
jest.mock('wx-server-sdk', () => mockSdkLoads('wx-server-sdk') || {}, { virtual: true });
jest.mock('@cloudbase/node-sdk', () => mockSdkLoads('@cloudbase/node-sdk') || {}, {
  virtual: true
});
jest.mock('@cloudbase/manager-node', () => mockSdkLoads('@cloudbase/manager-node') || {}, {
  virtual: true
});

let tool;
const procSpies = [];

beforeAll(() => {
  for (const m of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    procSpies.push(jest.spyOn(childProcess, m));
  }
  tool = require('../../scripts/manage-test-data');
});
afterAll(() => {
  procSpies.forEach((s) => s.mockRestore());
  cleanupTemp();
});
afterEach(() => {
  expect(mockSdkLoads).not.toHaveBeenCalled();
  procSpies.forEach((s) => expect(s).not.toHaveBeenCalled());
});

function fixture() {
  return JSON.parse(fs.readFileSync(FIXTURE_FILE, 'utf8'));
}

function seedInput(over) {
  return Object.assign(
    {
      registry: registry(),
      profile: 'test',
      targetEnvId: TEST_ENV,
      runId: RUN,
      fixture: fixture(),
      createdBy: 'tester-fake',
      now: NOW
    },
    over
  );
}

function memoryAdapter(initial) {
  const docs = new Map(Object.entries(initial || {}));
  const k = (c, id) => c + '/' + id;
  const adapter = {
    docs,
    getDocument: jest.fn(async (c, id) => docs.get(k(c, id)) || null),
    createDocument: jest.fn(async (c, id, data) => {
      docs.set(k(c, id), Object.assign({ _id: id }, data));
    }),
    deleteDocument: jest.fn(async (c, id) => {
      docs.delete(k(c, id));
    })
  };
  return adapter;
}

function adapterCalls(a) {
  return (
    a.getDocument.mock.calls.length +
    a.createDocument.mock.calls.length +
    a.deleteDocument.mock.calls.length
  );
}

function approval(plan, over) {
  return Object.assign(
    {
      approvalId: 'appr-' + plan.operation + '-' + Math.random().toString(36).slice(2, 8),
      approver: 'approver-fake',
      approvedAt: '2026-11-03T07:00:00Z',
      status: 'approved',
      scope: {
        operation: plan.operation,
        targetEnvId: plan.targetEnvId,
        runId: plan.runId,
        planHash: plan.planHash
      }
    },
    over
  );
}

function execInput(plan, adapter, over) {
  return Object.assign(
    {
      registry: registry(),
      profile: 'test',
      targetEnvId: TEST_ENV,
      plan,
      expectedPlanHash: plan.planHash,
      approval: approval(plan),
      ledgerDir: tempDir(),
      adapter,
      now: NOW
    },
    over
  );
}

async function seeded() {
  const plan = tool.planSeed(seedInput());
  const adapter = memoryAdapter();
  const manifest = await tool.executeSeed(execInput(plan, adapter));
  return { plan, adapter, manifest };
}

describe('V017 虚拟数据包（T017）', () => {
  test('仓库数据包扫描通过：openid 只用 test_、外链只用示例域名、无生产凭证集合', () => {
    const f = fixture();
    expect(tool.scanFixture(f)).toEqual([]);
    const text = JSON.stringify(f);
    const openids = text.match(/"openid":"[^"]*"/g) || [];
    expect(openids.length).toBeGreaterThan(0);
    openids.forEach((o) => expect(o).toMatch(/"openid":"test_/));
    (text.match(/https?:\/\/[^"\s]+/g) || []).forEach((u) =>
      expect(u).toMatch(/^https?:\/\/([a-z0-9-]+\.)*example\.(com|org|net)\//)
    );
    expect(text).not.toMatch(/cloud:\/\//);
    const collections = f.objects.map((o) => o.collection);
    ['auditLogs', 'invitations', 'bindCodes'].forEach((c) => expect(collections).not.toContain(c));
  });

  test('数据包文件名不在秘密黑名单内', () => {
    expect(path.basename(FIXTURE_FILE)).not.toMatch(/^\.env|project\.private\.config\.json$/i);
  });

  test.each([
    ['真实形态 openid', (f) => (f.objects[3].data.openid = 'oAbCdEf123456789xyz')],
    ['非示例域名外链', (f) => (f.objects[4].data.referenceLink = 'https://real-school.edu.cn/a')],
    ['生产存储文件 ID', (f) => (f.objects[4].data.cover = 'cloud://prod-env.bucket/a.jpg')],
    ['手机号形态', (f) => (f.objects[0].data.contact = '13812345678')],
    ['非示例邮箱', (f) => (f.objects[0].data.contact = 'someone@qq.com')],
    ['秘密键', (f) => (f.objects[0].data.apiToken = 'abc')],
    [
      '审计集合',
      (f) => f.objects.push({ key: 'audit-x', collection: 'auditLogs', data: { type: 'x' } })
    ],
    [
      '邀请凭证集合',
      (f) => f.objects.push({ key: 'inv-x', collection: 'invitations', data: { code: 'c' } })
    ],
    ['未知集合', (f) => (f.objects[0].collection = 'users')],
    ['自带 _id', (f) => (f.objects[0].data._id = 'fixed')],
    ['未知引用', (f) => (f.objects[3].data.memberId = '@ref:nobody')],
    ['非生成样片', (f) => (f.samples[0].source = 'https://example.com/photo.jpg')]
  ])('数据包含%s → 扫描拒绝，seed 预览也拒绝', (_label, mutate) => {
    const f = fixture();
    mutate(f);
    expect(tool.scanFixture(f).length).toBeGreaterThan(0);
    expect(() => tool.planSeed(seedInput({ fixture: f }))).toThrow(EnvPolicyError);
  });
});

describe('V018 / T018 拒绝先于任何数据读写', () => {
  const adapter = memoryAdapter();
  afterEach(() => expect(adapterCalls(adapter)).toBe(0));

  test.each([
    ['Production profile', { profile: 'production', targetEnvId: PROD_ENV }],
    ['Test profile 指向 Production ID', { targetEnvId: PROD_ENV }],
    ['未知环境', { targetEnvId: 'env-fake-unknown' }],
    ['占位目标', { targetEnvId: 'your-env-id' }],
    ['空目标', { targetEnvId: '' }],
    ['缺 profile', { profile: undefined }],
    ['缺批次 runId', { runId: undefined }],
    ['占位批次', { runId: 'TODO' }],
    ['空白批次', { runId: '   ' }],
    ['缺数据包', { fixture: undefined }],
    ['缺创建人', { createdBy: '' }]
  ])('seed 预览：%s', (_label, over) => {
    expect(() => tool.planSeed(seedInput(over))).toThrow(EnvPolicyError);
  });

  test.each([
    ['旧式自由格式', 'run-fake-0001'],
    ['后缀大写', '20261103-080000-AB12'],
    ['后缀 3 位', '20261103-080000-ab1'],
    ['缺时间段', '20261103-ab12'],
    ['不存在的日期', '20261331-080000-ab12'],
    ['2 月 30 日', '20260230-080000-ab12'],
    ['小时 24', '20261103-240000-ab12'],
    ['分钟 60', '20261103-086000-ab12'],
    ['前后空白', ' 20261103-080000-ab12'],
    ['非字符串', 20261103080000]
  ])('runId 格式不符（%s）→ 拒绝', (_label, runId) => {
    expect(tool.isValidRunId(runId)).toBe(false);
    expect(() => tool.planSeed(seedInput({ runId }))).toThrow(EnvPolicyError);
  });

  test('runId 合规格式 YYYYMMDD-HHmmss-xxxx 通过', () => {
    expect(tool.isValidRunId(RUN)).toBe(true);
    expect(tool.isValidRunId('20240229-235959-0z9a')).toBe(true);
  });

  test('Test 登记未核实 → 拒绝', () => {
    const reg = registry();
    reg.profiles.test.verificationState = 'pending';
    expect(() => tool.planSeed(seedInput({ registry: reg }))).toThrow(EnvPolicyError);
  });

  test.each([
    [
      'Production profile',
      (i) => Object.assign(i, { profile: 'production', targetEnvId: PROD_ENV })
    ],
    ['未知环境', (i) => (i.targetEnvId = 'env-fake-unknown')],
    ['缺执行计划', (i) => (i.plan = undefined)],
    ['计划被改动', (i) => (i.plan = Object.assign({}, i.plan, { runId: RUN_OTHER }))],
    ['预期计划哈希不符', (i) => (i.expectedPlanHash = 'deadbeef')],
    ['缺批准', (i) => (i.approval = undefined)],
    ['命令行式批准', (i) => (i.approval = '已批准=true')],
    ['批准范围是其他批次', (i) => (i.approval.scope.runId = RUN_OTHER)],
    ['批准范围是清理而非 seed', (i) => (i.approval.scope.operation = 'cleanup')],
    ['批准缺审批人', (i) => (i.approval.approver = '')],
    ['批准时间在未来', (i) => (i.approval.approvedAt = '2027-01-01T00:00:00Z')],
    ['批准已过期（超过 24 小时）', (i) => (i.approval.approvedAt = '2026-11-02T07:59:59Z')],
    ['批准环境不符', (i) => (i.approval.scope.targetEnvId = PROD_ENV)],
    ['批准已撤销', (i) => (i.approval.status = 'revoked')]
  ])('seed 执行：%s', async (_label, mutate) => {
    const plan = tool.planSeed(seedInput());
    const input = execInput(plan, adapter);
    mutate(input);
    await expect(tool.executeSeed(input)).rejects.toThrow(EnvPolicyError);
  });

  test.each([
    ['Production profile', { profile: 'production', targetEnvId: PROD_ENV }],
    ['未知环境', { targetEnvId: 'env-fake-unknown' }],
    ['缺批次清单', { runManifest: undefined }],
    ['清单缺 runId', { runManifest: { targetEnvId: TEST_ENV, fixtureHash: 'h', objects: [] } }]
  ])('cleanup 预览：%s', (_label, over) => {
    const input = Object.assign(
      { registry: registry(), profile: 'test', targetEnvId: TEST_ENV, runManifest: {} },
      over
    );
    expect(() => tool.planCleanup(input)).toThrow(EnvPolicyError);
  });

  test('cleanup 范围错配：清单属于其他环境 → 拒绝', async () => {
    const { manifest } = await seeded();
    const other = Object.assign({}, manifest, { targetEnvId: 'env-fake-test-zz' });
    expect(() =>
      tool.planCleanup({
        registry: registry(),
        profile: 'test',
        targetEnvId: TEST_ENV,
        runManifest: other
      })
    ).toThrow(EnvPolicyError);
  });

  test('审计误删：清单内含 auditLogs 对象 → 整个清理计划拒绝', async () => {
    const { manifest } = await seeded();
    manifest.objects.push({ collection: 'auditLogs', id: RUN + '-audit-1', status: 'created' });
    expect(() =>
      tool.planCleanup({
        registry: registry(),
        profile: 'test',
        targetEnvId: TEST_ENV,
        runManifest: manifest
      })
    ).toThrow(EnvPolicyError);
  });

  test('CLI 只有预览：execute / --yes / 已批准=true 均拒绝', () => {
    expect(() => tool.runCli(['--mode', 'execute-seed'])).toThrow(EnvPolicyError);
    expect(() => tool.runCli(['--mode', 'preview-seed', '--yes'])).toThrow(EnvPolicyError);
    expect(() => tool.runCli(['--mode', 'preview-cleanup', '--approved', '已批准=true'])).toThrow(
      EnvPolicyError
    );
  });

  test('源码不加载 SDK / CLI / 子进程，也不写审计', () => {
    const src = fs.readFileSync(SCRIPT_FILE, 'utf8');
    expect(src).not.toMatch(/require\(['"](wx-server-sdk|@cloudbase\/[^'"]+|child_process)['"]\)/);
    expect(src).not.toMatch(/wx\.cloud\.|cloud\.init|writeAudit/);
  });
});

describe('T019 seed：默认预览、确定性 ID、重试与部分失败', () => {
  test('预览只生成计划，不触达适配器；ID 由批次与 key 确定，引用已改写', () => {
    const plan = tool.planSeed(seedInput());
    expect(plan.mode).toBe('preview');
    expect(plan.state).toBe('planned');
    expect(plan.targetEnvId).toBe(TEST_ENV);
    plan.objects.forEach((o) => {
      expect(o.id.indexOf(RUN + '-')).toBe(0);
      expect(o.data[tool.RUN_MARKER_FIELD]).toBe(RUN);
    });
    const binding = plan.objects.find((o) => o.collection === 'wechatBindings');
    expect(binding.data.memberId).toBe(RUN + '-member-staff-01');
    expect(tool.planSeed(seedInput()).planHash).toBe(plan.planHash);
    expect(tool.planSeed(seedInput({ runId: RUN2 })).planHash).not.toBe(plan.planHash);
  });

  test('样片上传在 TV-05 前只列入清单并标记 blocked', () => {
    const plan = tool.planSeed(seedInput());
    expect(plan.files.length).toBeGreaterThan(0);
    plan.files.forEach((f) => {
      expect(f.status).toBe('blocked');
      expect(f.cloudPath.indexOf('test-runs/' + RUN + '/')).toBe(0);
    });
  });

  test('获准执行：逐个按准确 ID 创建，状态 completed，并记录批次清单', async () => {
    const { plan, adapter, manifest } = await seeded();
    expect(manifest.state).toBe('completed');
    expect(manifest.runId).toBe(RUN);
    expect(manifest.fixtureHash).toBe(plan.fixtureHash);
    expect(adapter.createDocument).toHaveBeenCalledTimes(plan.objects.length);
    adapter.createDocument.mock.calls.forEach(([c, id], i) => {
      expect([c, id]).toEqual([plan.objects[i].collection, plan.objects[i].id]);
    });
    expect(adapter.deleteDocument).not.toHaveBeenCalled();
    expect(manifest.retryList).toEqual([]);
  });

  test('重试不重复创建：本批已存在的对象标记 existing', async () => {
    const { adapter } = await seeded();
    const plan = tool.planSeed(seedInput());
    adapter.createDocument.mockClear();
    const again = await tool.executeSeed(execInput(plan, adapter));
    expect(again.state).toBe('completed');
    expect(adapter.createDocument).not.toHaveBeenCalled();
    again.objects.forEach((o) => expect(o.status).toBe('existing'));
  });

  test('部分失败：停止后续创建，已建对象与重试清单可追踪', async () => {
    const plan = tool.planSeed(seedInput());
    const adapter = memoryAdapter();
    const real = adapter.createDocument.getMockImplementation();
    let n = 0;
    adapter.createDocument.mockImplementation(async (...args) => {
      if (++n === 3) throw new Error('simulated write failure');
      return real(...args);
    });
    const manifest = await tool.executeSeed(execInput(plan, adapter));
    expect(manifest.state).toBe('partial');
    expect(manifest.objects.map((o) => o.status)).toEqual([
      'created',
      'created',
      'failed',
      'pending',
      'pending'
    ]);
    expect(manifest.retryList.map((o) => o.id)).toEqual(plan.objects.slice(2).map((o) => o.id));
    expect(adapter.createDocument).toHaveBeenCalledTimes(3);
  });

  test('同 ID 已被其他批次占用 → conflict 并停止，不覆盖', async () => {
    const plan = tool.planSeed(seedInput());
    const first = plan.objects[0];
    const adapter = memoryAdapter({
      [first.collection + '/' + first.id]: { _id: first.id, testRunId: RUN_OTHER }
    });
    const manifest = await tool.executeSeed(execInput(plan, adapter));
    expect(manifest.state).toBe('partial');
    expect(manifest.objects[0].status).toBe('conflict');
    expect(adapter.createDocument).not.toHaveBeenCalled();
  });

  test('批准时间恰在 24 小时边界内 → 可执行', async () => {
    const plan = tool.planSeed(seedInput());
    const adapter = memoryAdapter();
    const input = execInput(plan, adapter);
    input.approval.approvedAt = '2026-11-02T08:00:00Z';
    expect((await tool.executeSeed(input)).state).toBe('completed');
  });

  test('同一批准只能消费一次', async () => {
    const plan = tool.planSeed(seedInput());
    const adapter = memoryAdapter();
    const input = execInput(plan, adapter);
    await tool.executeSeed(input);
    const calls = adapterCalls(adapter);
    await expect(tool.executeSeed(Object.assign({}, input))).rejects.toThrow(EnvPolicyError);
    expect(adapterCalls(adapter)).toBe(calls);
  });
});

describe('T020 cleanup：collection + id + 批次标记三重匹配', () => {
  function cleanupPlan(manifest, over) {
    return tool.planCleanup(
      Object.assign(
        { registry: registry(), profile: 'test', targetEnvId: TEST_ENV, runManifest: manifest },
        over
      )
    );
  }

  test('预览只列本批准确对象，文件在 TV-05 前 blocked，不触达适配器', async () => {
    const { manifest, adapter } = await seeded();
    const before = adapterCalls(adapter);
    const plan = cleanupPlan(manifest);
    expect(plan.mode).toBe('preview');
    expect(plan.state).toBe('previewed');
    expect(plan.deletions.map((d) => d.id)).toEqual(manifest.objects.map((o) => o.id));
    plan.deletions.forEach((d) => expect(d.expectedMarker).toBe(RUN));
    plan.files.forEach((f) => expect(f.status).toBe('blocked'));
    expect(adapterCalls(adapter)).toBe(before);
  });

  test('获准执行只删清单内本批对象；其他批次、常驻账号与审计保留', async () => {
    const { manifest, adapter } = await seeded();
    adapter.docs.set('members/resident-admin-1', { _id: 'resident-admin-1', name: '常驻管理' });
    adapter.docs.set('members/' + RUN2 + '-member-x', {
      _id: RUN2 + '-member-x',
      testRunId: RUN2
    });
    adapter.docs.set('auditLogs/a-1', { _id: 'a-1', type: 'seed' });
    const plan = cleanupPlan(manifest);
    const record = await tool.executeCleanup(execInput(plan, adapter));
    expect(record.state).toBe('completed');
    expect(record.results.every((r) => r.status === 'deleted')).toBe(true);
    expect(adapter.deleteDocument.mock.calls.map((c) => c[1])).toEqual(
      manifest.objects.map((o) => o.id)
    );
    expect([...adapter.docs.keys()].sort()).toEqual([
      'auditLogs/a-1',
      'members/' + RUN2 + '-member-x',
      'members/resident-admin-1'
    ]);
    expect(record.retainedCollections).toContain('auditLogs');
  });

  test('对象标记不符（已被改写或属其他批次）→ 停止，不删除', async () => {
    const { manifest, adapter } = await seeded();
    const first = manifest.objects[0];
    adapter.docs.get(first.collection + '/' + first.id).testRunId = RUN2;
    const record = await tool.executeCleanup(execInput(cleanupPlan(manifest), adapter));
    expect(record.state).toBe('partial');
    expect(record.results[0].status).toBe('mismatch');
    expect(adapter.deleteDocument).not.toHaveBeenCalled();
  });

  test('对象已不存在 → 记录 absent，继续其余', async () => {
    const { manifest, adapter } = await seeded();
    const first = manifest.objects[0];
    adapter.docs.delete(first.collection + '/' + first.id);
    const record = await tool.executeCleanup(execInput(cleanupPlan(manifest), adapter));
    expect(record.state).toBe('completed');
    expect(record.results[0].status).toBe('absent');
    expect(adapter.deleteDocument).toHaveBeenCalledTimes(manifest.objects.length - 1);
  });

  test.each([
    ['按姓名筛选', (m) => (m.objects[0] = { collection: 'members', name: '测试干事丙（虚构）' })],
    ['前缀筛选', (m) => (m.objects[0] = { collection: 'members', prefix: RUN })],
    ['通配 ID', (m) => (m.objects[0].id = RUN + '-*')],
    ['其他批次 ID', (m) => (m.objects[0].id = RUN2 + '-member-office-01')],
    ['常驻账号 ID', (m) => (m.objects[0].id = 'resident-admin-1')],
    ['空清单', (m) => (m.objects = [])]
  ])('清单含%s → 预览拒绝', async (_label, mutate) => {
    const { manifest } = await seeded();
    mutate(manifest);
    expect(() => cleanupPlan(manifest)).toThrow(EnvPolicyError);
  });

  test('受保护的常驻 ID 即使带本批前缀也拒绝', async () => {
    const { manifest } = await seeded();
    expect(() => cleanupPlan(manifest, { protectedIds: [manifest.objects[0].id] })).toThrow(
      EnvPolicyError
    );
  });

  test('seed 批准不能用于 cleanup', async () => {
    const { manifest, adapter } = await seeded();
    const plan = cleanupPlan(manifest);
    const input = execInput(plan, adapter);
    input.approval.scope.operation = 'seed';
    const before = adapterCalls(adapter);
    await expect(tool.executeCleanup(input)).rejects.toThrow(EnvPolicyError);
    expect(adapterCalls(adapter)).toBe(before);
  });
});
