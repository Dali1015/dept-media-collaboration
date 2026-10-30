/**
 * 审计只追加写入 helper（T009、CL-015、NFR-005/006、R09）。
 * 只新增不改写；无删除/更新接口。调用时的 store 可为事务 store 与业务写入同原子。
 * 写入前递归剥离素材位置类字段：审计副本同样不得让行政/干事读到未授权位置（CL-010、NFR-007）。
 */

const { stripMaterialFields } = require('./permission');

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

module.exports = { writeAudit };
