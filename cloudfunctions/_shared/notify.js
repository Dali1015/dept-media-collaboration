/**
 * 系统内通知写入 helper（T010、CL-008、NOTIFY-001）。
 * 去重键：eventId + recipientId；同一事件同一接收人只保留一条，不因重试重复生成。
 * 调用时传入事务 store 可与业务写入原子；非事务场景 find→insert 也保证同一流程内不重复。
 */

async function writeNotify(store, { eventId, recipients, type, summary }) {
  const created = [];
  for (const recipientId of recipients || []) {
    if (!recipientId) continue;
    const existing = await store.find('notifications', { eventId, recipientId });
    if (existing.length) continue;
    const doc = await store.insert('notifications', {
      eventId,
      recipientId,
      type,
      summary: summary || {},
      createdAt: new Date()
    });
    created.push(doc);
  }
  return created;
}

module.exports = { writeNotify };