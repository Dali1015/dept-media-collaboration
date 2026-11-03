/**
 * 006 T016：资源差异计划（V013；ENV-008/014）。纯离线：当前状态为合成证据，不创建索引、不调用云 API。
 */
const fs = require('fs');
const path = require('path');
const { planSchema } = require('../../scripts/deploy-guard');
const { EnvPolicyError } = require('../../scripts/environment-policy');

const ix = (name, field, unique) => ({ name, keys: [{ field, direction: 1 }], unique: !!unique });
const col = (name, indexes, rules) => ({
  name,
  rules: rules || { read: false, write: false },
  indexes: indexes || []
});

function decisions(plan) {
  return plan.items.map((i) => [i.kind, i.collection, i.name || '', i.decision]);
}

test('资源清单：13 函数、20 集合客户端读写为 false、索引待 TV-04、无秘密值、不自动部署', () => {
  const inv = require('../../infrastructure/cloud-resources.json');
  const { COLLECTIONS } = require('../../cloudfunctions/_shared/constants');
  const { FUNCTION_NAMES, findSecretKeys } = require('../../scripts/environment-policy');
  expect(inv.functions.map((f) => f.name)).toEqual(FUNCTION_NAMES.slice());
  expect(inv.collections.map((c) => c.name)).toEqual(COLLECTIONS);
  for (const c of inv.collections) {
    expect(c.rules).toEqual({ read: false, write: false });
    expect(c.indexes).toEqual([]);
  }
  expect(inv.autoDeploy).toBe(false);
  expect(findSecretKeys(inv)).toEqual([]);
  expect(inv.protectedVariableNames).toEqual(['BOOTSTRAP_TOKEN']);
});

test('相同定义重复计划：全部 skip，无 DDL', () => {
  const desired = { collections: [col('tasks', [ix('by_status', 'status')])] };
  const plan = planSchema({ profile: 'test', desired, current: desired });
  expect(plan.blocked).toBe(false);
  expect(plan.items.every((i) => i.decision === 'skip')).toBe(true);
  expect(planSchema({ profile: 'test', desired, current: desired }).planHash).toBe(plan.planHash);
});

test('新集合与新非唯一索引在 Test 计划 create', () => {
  const plan = planSchema({
    profile: 'test',
    desired: { collections: [col('tasks', [ix('by_status', 'status')]), col('configs')] },
    current: { collections: [col('tasks')] }
  });
  expect(decisions(plan)).toEqual([
    ['rules', 'tasks', '', 'skip'],
    ['index', 'tasks', 'by_status', 'create'],
    ['collection', 'configs', '', 'create']
  ]);
  expect(plan.blocked).toBe(false);
});

test.each([
  [
    '同名不同定义',
    [col('tasks', [ix('by_status', 'state')])],
    [col('tasks', [ix('by_status', 'status')])]
  ],
  [
    '异名重复（同定义不同名）',
    [col('tasks', [ix('by_s', 'status')])],
    [col('tasks', [ix('by_status', 'status')])]
  ],
  ['新唯一索引', [col('tasks', [ix('uniq_code', 'code', true)])], [col('tasks')]],
  ['待删除索引', [col('tasks')], [col('tasks', [ix('by_status', 'status')])]],
  ['待删除集合', [col('tasks')], [col('tasks'), col('legacy')]],
  ['规则变化', [col('tasks', [], { read: true, write: false })], [col('tasks')]]
])('%s → block，计划停止', (_l, desired, current) => {
  const plan = planSchema({
    profile: 'test',
    desired: { collections: desired },
    current: { collections: current }
  });
  expect(plan.blocked).toBe(true);
});

test('Production：新集合/索引不自动应用（候选 20 与历史 19 差异不自动补建）', () => {
  const plan = planSchema({
    profile: 'production',
    desired: { collections: [col('tasks'), col('joinApplications')] },
    current: { collections: [col('tasks')] }
  });
  expect(plan.blocked).toBe(true);
  expect(plan.items.find((i) => i.collection === 'joinApplications').decision).toBe('block');
});

test.each([
  ['缺用途', { profile: undefined }],
  ['development', { profile: 'development' }],
  ['缺当前证据', { current: undefined }],
  ['证据含秘密字段', { current: { collections: [], secretKey: 'x' } }]
])('%s → 拒绝', (_l, over) => {
  const input = Object.assign(
    { profile: 'test', desired: { collections: [] }, current: { collections: [] } },
    over
  );
  expect(() => planSchema(input)).toThrow(EnvPolicyError);
});

test('计划输出不含 --force/--yes 或删除重建指令', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'scripts', 'deploy-guard.js'),
    'utf8'
  );
  expect(src).not.toMatch(/['"]--(force|yes)['"]/);
  const plan = planSchema({
    profile: 'test',
    desired: { collections: [col('a', [ix('i', 'f')])] },
    current: { collections: [] }
  });
  expect(JSON.stringify(plan)).not.toMatch(/force|yes|drop|delete/i);
});
