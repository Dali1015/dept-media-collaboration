/**
 * 审计只追加写入 helper（T009、CL-015、NFR-005/006、R09）。
 * 只新增不改写；无删除/更新接口。调用时的 store 可为事务 store 与业务写入同原子。
 * 写入前剥离素材位置类字段：审计副本同样不得让行政/干事读到未授权位置（CL-010、NFR-007）。
 */

const { MATERIAL_LOCATION_FIELDS } = require('./permission');

function deepClone(x) {
  if (x instanceof Date) return new Date(x.getTime());
  if (Array.isArray(x)) return x.map(deepClone);
  if (x && typeof x === 'object') {
    const out = {};
    for (const k of Object.keys(x)) out[k] = deepClone(x[k]);
    return out;
  }
  return x;
}

function deleteByPath(doc, path) {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null) return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') delete cur[parts[parts.length - 1]];
}

function stripMaterialFields(value) {
  if (value == null || typeof value !== 'object') return value;
  const out = deepClone(value);
  MATERIAL_LOCATION_FIELDS.forEach((p) => deleteByPath(out, p));
  return out;
}

async function writeAudit(store, entry) {
  const record = Object.assign(
    {
      actorId: null,
      roleAtOp: [],
      type: 'general',
      objectType: null,
      objectId: null,
      result: 'success',
      before: null,
      after: null,
      reason: null
    },
    entry,
    { occurredAt: new Date() }
  );
  record.before = stripMaterialFields(record.before);
  record.after = stripMaterialFields(record.after);
  return store.insert('auditLogs', record);
}

module.exports = { writeAudit, stripMaterialFields };
