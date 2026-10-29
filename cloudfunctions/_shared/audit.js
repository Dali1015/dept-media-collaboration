/**
 * 审计只追加写入 helper（T009、CL-015、NFR-005/006）。
 * 只新增不改写；无删除/更新接口。调用时的 store 可为事务 store 以与业务写入同原子。
 */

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
  return store.insert('auditLogs', record);
}

module.exports = { writeAudit };