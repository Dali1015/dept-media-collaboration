/**
 * 006 T013：部署保护（V009/V011/V012；ENV-004/006/012/018）。
 * 部署适配器为 jest 模拟；所有拒绝用例断言适配器调用 0 次。不断言候选错误码字符串。
 */
const fs = require('fs');
const path = require('path');
const { registry } = require('../helpers/environment');
const { tempSource, tempDir, cleanupTemp } = require('../helpers/artifact');
const { buildArtifact } = require('../../scripts/build-environment');
const guard = require('../../scripts/deploy-guard');
const { EnvPolicyError, FUNCTION_NAMES } = require('../../scripts/environment-policy');

const NOW = new Date('2026-11-03T08:00:00Z');
/** 虚构的 git 提交号（产物 sourceVersion，批准须绑定）。 */
const COMMIT = 'fa1ce0de0001';
const TEST_ID = { profile: 'test', allowedEnvIds: ['env-fake-test-a1'] };
const PROD_ID = { profile: 'production', allowedEnvIds: ['env-fake-prod-b2'] };
const ALL = { operation: 'update-function-code', functions: FUNCTION_NAMES.slice() };

let root;
let testArtifact;
let prodArtifact;

beforeAll(() => {
  root = tempSource();
  const base = { root, sourceVersion: COMMIT, registry: registry() };
  testArtifact = buildArtifact(Object.assign({ profile: 'test', releaseId: 't-1' }, base)).outDir;
  prodArtifact = buildArtifact(
    Object.assign({ profile: 'production', releaseId: 'p-1' }, base)
  ).outDir;
});
afterAll(cleanupTemp);

function testInput(over) {
  return Object.assign(
    {
      registry: registry(),
      profile: 'test',
      targetEnvId: 'env-fake-test-a1',
      artifactDir: testArtifact,
      identity: TEST_ID,
      operationScope: ALL,
      args: []
    },
    over || {}
  );
}

function prodInput(over) {
  return testInput(
    Object.assign(
      {
        profile: 'production',
        targetEnvId: 'env-fake-prod-b2',
        artifactDir: prodArtifact,
        identity: PROD_ID
      },
      over || {}
    )
  );
}

function approvalFor(plan, over) {
  return Object.assign(
    {
      approvalId: 'apr-' + Math.random().toString(36).slice(2, 10),
      approver: 'reviewer-fake',
      approvedAt: '2026-11-03T07:00:00Z',
      status: 'approved',
      scope: {
        targetEnvId: plan.targetEnvId,
        commit: plan.sourceVersion,
        artifactHash: plan.artifactHash,
        planHash: plan.planHash,
        operationScope: plan.operationScope
      }
    },
    over || {}
  );
}

function adapter(results) {
  let i = 0;
  return {
    updateFunctionCode: jest.fn(async () => {
      const r = results ? results[i++] : 'success';
      if (r === 'throw') throw new Error('failed');
      return r === undefined ? undefined : { status: r };
    })
  };
}

async function expectRejected(promiseOrFn) {
  const p = typeof promiseOrFn === 'function' ? Promise.resolve().then(promiseOrFn) : promiseOrFn;
  await expect(p).rejects.toBeInstanceOf(EnvPolicyError);
}

describe('V009 目标省略/冲突', () => {
  test('预览：显式 Test 目标生成计划，覆盖 13 函数且带 planHash', () => {
    const plan = guard.planDeployment(testInput());
    expect(plan.targetEnvId).toBe('env-fake-test-a1');
    expect(plan.steps.map((s) => s.function)).toEqual(FUNCTION_NAMES.slice());
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test.each([
    ['省略目标', { targetEnvId: undefined }],
    ['省略用途', { profile: undefined }],
    ['以 Test 模式指定 Production ID', { targetEnvId: 'env-fake-prod-b2' }],
    ['未登记目标', { targetEnvId: 'env-fake-other' }],
    ['Production 产物用于 Test', { artifactDir: prodArtifact }],
    [
      'Test 身份范围含 Production',
      { identity: { profile: 'test', allowedEnvIds: ['env-fake-prod-b2'] } }
    ],
    [
      '身份通配',
      { identity: { profile: 'test', allowedEnvIds: ['env-fake-test-a1'], allowAll: true } }
    ],
    ['缺身份', { identity: undefined }],
    ['缺产物', { artifactDir: undefined }],
    ['范围含未知函数', { operationScope: { operation: 'update-function-code', functions: ['x'] } }],
    ['范围为删除重建', { operationScope: { operation: 'delete-and-create', functions: ['auth'] } }],
    ['--yes', { args: ['--yes'] }],
    ['--force', { args: ['--force'] }],
    ['已批准=true', { args: ['已批准=true'] }],
    ['approved=true', { args: ['approved=true'] }]
  ])('%s → 拒绝，适配器 0 次', async (_l, over) => {
    const a = adapter();
    expect(() => guard.planDeployment(testInput(over))).toThrow(EnvPolicyError);
    await expectRejected(
      guard.executeDeployment(Object.assign(testInput(over), { adapter: a, ledgerDir: tempDir() }))
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('Test 身份指向 Production 部署 → 拒绝', async () => {
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(prodInput({ identity: TEST_ID, adapter: a, ledgerDir: tempDir() }))
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('命令行入口不提供执行模式（TV-02 未关闭）', () => {
    expect(() => guard.runCli(['--mode', 'execute'])).toThrow(EnvPolicyError);
    expect(() => guard.runCli(['--mode', 'preview', '--yes'])).toThrow(EnvPolicyError);
    expect(() => guard.runCli(['--unknown', 'x'])).toThrow(EnvPolicyError);
  });
});

describe('V011 批准记录', () => {
  function run(over, approvalOver, extra) {
    const input = prodInput(over);
    const plan = guard.planDeployment(input);
    const a = adapter();
    const approval = approvalOver === null ? undefined : approvalFor(plan, approvalOver || {});
    return {
      a,
      plan,
      approval,
      promise: guard.executeDeployment(
        Object.assign(
          input,
          {
            adapter: a,
            approval,
            expectedPlanHash: plan.planHash,
            confirmTargetEnvId: 'env-fake-prod-b2',
            ledgerDir: tempDir(),
            now: NOW
          },
          extra || {}
        )
      )
    };
  }

  test('Production：结构化批准 + 完整 ID 确认后逐项执行', async () => {
    const { a, promise } = run();
    const res = await promise;
    expect(res.completed).toBe(true);
    expect(a.updateFunctionCode).toHaveBeenCalledTimes(13);
    expect(a.updateFunctionCode.mock.calls[0][0].targetEnvId).toBe('env-fake-prod-b2');
  });

  test.each([
    ['无批准', null],
    ['命令行文本批准', 'never'],
    ['缺审批人', { approver: '' }],
    ['审批人为占位', { approver: 'TODO' }],
    ['缺时间', { approvedAt: undefined }],
    ['无时区的时间', { approvedAt: '2026-11-03T07:00:00' }],
    ['未来时间', { approvedAt: '2099-01-01T00:00:00Z' }],
    ['刚好晚 1 秒（未来）', { approvedAt: '2026-11-03T08:00:01Z' }],
    ['已过期（超过 24 小时）', { approvedAt: '2026-11-02T07:59:59Z' }],
    ['已撤销', { status: 'revoked' }],
    ['布尔批准', { status: true }],
    ['目标不符', { scope: 'target' }],
    ['提交号不符', { scope: 'commit' }],
    ['缺提交号', { scope: 'no-commit' }],
    ['产物哈希不符', { scope: 'artifact' }],
    ['计划哈希不符', { scope: 'plan' }],
    ['操作范围不符', { scope: 'ops' }]
  ])('%s → 拒绝，适配器 0 次', async (_l, kind) => {
    const input = prodInput();
    const plan = guard.planDeployment(input);
    let approval;
    if (kind === 'never') approval = '已批准=true';
    else if (kind && kind.scope) {
      approval = approvalFor(plan);
      if (kind.scope === 'target') approval.scope.targetEnvId = 'env-fake-test-a1';
      if (kind.scope === 'commit') approval.scope.commit = 'fa1ce0de0002';
      if (kind.scope === 'no-commit') delete approval.scope.commit;
      if (kind.scope === 'artifact') approval.scope.artifactHash = 'a'.repeat(64);
      if (kind.scope === 'plan') approval.scope.planHash = 'b'.repeat(64);
      if (kind.scope === 'ops')
        approval.scope.operationScope = { operation: 'update-function-code', functions: ['auth'] };
    } else if (kind) approval = approvalFor(plan, kind);
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(
        Object.assign(input, {
          adapter: a,
          approval,
          expectedPlanHash: plan.planHash,
          confirmTargetEnvId: 'env-fake-prod-b2',
          ledgerDir: tempDir(),
          now: NOW
        })
      )
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('批准时间恰在 24 小时边界内 → 通过', async () => {
    const { a, promise } = run({}, { approvedAt: '2026-11-02T08:00:00Z' });
    expect((await promise).completed).toBe(true);
    expect(a.updateFunctionCode).toHaveBeenCalledTimes(13);
  });

  test('产物不是由提交号构建（sourceVersion 非提交号）→ 批准无法绑定，拒绝', async () => {
    const out = buildArtifact({
      root,
      profile: 'production',
      releaseId: 'p-noncommit',
      sourceVersion: 'src-fake-0001',
      registry: registry()
    }).outDir;
    const input = prodInput({ artifactDir: out });
    const plan = guard.planDeployment(input);
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(
        Object.assign(input, {
          adapter: a,
          approval: approvalFor(plan),
          expectedPlanHash: plan.planHash,
          confirmTargetEnvId: 'env-fake-prod-b2',
          ledgerDir: tempDir(),
          now: NOW
        })
      )
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('Test 部署使用同一套批准：环境字段指向 Production 或过期均拒绝', async () => {
    for (const over of [
      (p) => (p.scope.targetEnvId = 'env-fake-prod-b2'),
      (p) => (p.approvedAt = '2026-11-01T00:00:00Z')
    ]) {
      const input = testInput();
      const plan = guard.planDeployment(input);
      const approval = approvalFor(plan);
      over(approval);
      const a = adapter();
      await expectRejected(
        guard.executeDeployment(
          Object.assign(input, {
            adapter: a,
            approval,
            expectedPlanHash: plan.planHash,
            ledgerDir: tempDir(),
            now: NOW
          })
        )
      );
      expect(a.updateFunctionCode).not.toHaveBeenCalled();
    }
  });

  test('缺少或输错 Production 完整 ID 确认 → 拒绝', async () => {
    for (const confirm of [undefined, '', 'env-fake-prod', 'ENV-FAKE-PROD-B2']) {
      const { a, promise } = run({}, {}, { confirmTargetEnvId: confirm });
      await expectRejected(promise);
      expect(a.updateFunctionCode).not.toHaveBeenCalled();
    }
  });

  test('批准只能使用一次：第二次复用被拒绝', async () => {
    const input = prodInput();
    const plan = guard.planDeployment(input);
    const approval = approvalFor(plan);
    const ledgerDir = tempDir();
    const common = {
      approval,
      expectedPlanHash: plan.planHash,
      confirmTargetEnvId: 'env-fake-prod-b2',
      ledgerDir,
      now: NOW
    };
    await guard.executeDeployment(Object.assign(prodInput(), common, { adapter: adapter() }));
    const a2 = adapter();
    await expectRejected(
      guard.executeDeployment(Object.assign(prodInput(), common, { adapter: a2 }))
    );
    expect(a2.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('产物变化后必须重新批准（计划哈希改变）', async () => {
    const input = prodInput();
    const plan = guard.planDeployment(input);
    const approval = approvalFor(plan);
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(
        Object.assign(input, {
          operationScope: { operation: 'update-function-code', functions: ['auth', 'task'] },
          adapter: a,
          approval,
          expectedPlanHash: plan.planHash,
          confirmTargetEnvId: 'env-fake-prod-b2',
          ledgerDir: tempDir(),
          now: NOW
        })
      )
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });

  test('产物文件被改动 → 执行前校验拒绝', async () => {
    const r2 = tempSource();
    const out = buildArtifact({
      root: r2,
      profile: 'production',
      releaseId: 'p-tamper',
      sourceVersion: COMMIT,
      registry: registry()
    }).outDir;
    const input = prodInput({ artifactDir: out });
    const plan = guard.planDeployment(input);
    fs.appendFileSync(path.join(out, 'cloudfunctions', 'auth', 'index.js'), '\n// changed');
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(
        Object.assign(input, {
          adapter: a,
          approval: approvalFor(plan),
          expectedPlanHash: plan.planHash,
          confirmTargetEnvId: 'env-fake-prod-b2',
          ledgerDir: tempDir(),
          now: NOW
        })
      )
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });
});

describe('V012 部分失败', () => {
  async function runTest(results) {
    const input = testInput();
    const plan = guard.planDeployment(input);
    const a = adapter(results);
    const res = await guard.executeDeployment(
      Object.assign(input, {
        adapter: a,
        approval: approvalFor(plan),
        expectedPlanHash: plan.planHash,
        ledgerDir: tempDir(),
        now: NOW
      })
    );
    return { a, res };
  }

  test('第 3 个函数失败：停止，记录成功/失败/跳过，不重试', async () => {
    const { a, res } = await runTest(['success', 'success', 'throw']);
    expect(a.updateFunctionCode).toHaveBeenCalledTimes(3);
    expect(res.completed).toBe(false);
    expect(res.records.map((r) => r.status)).toEqual(
      ['success', 'success', 'failed'].concat(Array(10).fill('skipped'))
    );
    for (const r of res.records) {
      expect(r).toMatchObject({ targetEnvId: 'env-fake-test-a1', sourceVersion: COMMIT });
      expect(r.planHash).toBe(res.planHash);
    }
  });

  test('结果未知：标 unknown 并停止依赖操作', async () => {
    const { a, res } = await runTest(['success', undefined]);
    expect(a.updateFunctionCode).toHaveBeenCalledTimes(2);
    expect(res.records[1].status).toBe('unknown');
    expect(res.records[2].status).toBe('skipped');
  });

  test('Test 部署同样要求结构化批准', async () => {
    const input = testInput();
    const plan = guard.planDeployment(input);
    const a = adapter();
    await expectRejected(
      guard.executeDeployment(
        Object.assign(input, { adapter: a, expectedPlanHash: plan.planHash, ledgerDir: tempDir() })
      )
    );
    expect(a.updateFunctionCode).not.toHaveBeenCalled();
  });
});

describe('deploy-environment.ps1 薄封装', () => {
  const ps1 = fs.readFileSync(
    path.join(__dirname, '..', '..', 'scripts', 'deploy-environment.ps1'),
    'utf8'
  );

  test('只提供 preview / plan-schema，目标与登记必填', () => {
    expect(ps1).toMatch(/ValidateSet\('preview', 'plan-schema'\)/);
    expect(ps1).toMatch(/\[Parameter\(Mandatory = \$true\)\]\[string\]\$TargetEnvId/);
    expect(ps1).toMatch(/deploy-guard\.js/);
  });

  test('不调用任何云 CLI，也不带 --force/--yes', () => {
    const code = ps1.replace(/<#[\s\S]*?#>/g, '');
    expect(code).not.toMatch(/\b(tcb|cloudbase|cli\.bat)\b/i);
    expect(code).not.toMatch(/--force|--yes/);
  });
});
