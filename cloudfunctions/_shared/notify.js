/**
 * 系统内通知写入 helper（T010、CL-008、NOTIFY-001、R02）。
 * 去重键：eventId + recipientId；同一事件同一接收人只保留一条，不因重试重复生成。
 * 云开发事务只支持 doc 操作，因此用确定性文档 ID 去重（get → setDoc），不再使用 where 查询。
 */

const { hashToken } = require('./token');

/** Resolve role recipients before entering a document-only transaction. */
async function roleRecipients(store, roles) {
  const members = await store.find('members', { status: 'active' });
  return members
    .filter((member) => (member.roles || []).some((role) => roles.indexOf(role) >= 0))
    .map((member) => member._id);
}

function notifyId(eventId, recipientId) {
  return hashToken('notify:' + eventId + ':' + recipientId).slice(0, 32);
}

async function writeNotify(store, { eventId, recipients, type, summary }) {
  const created = [];
  for (const recipientId of recipients || []) {
    if (!recipientId) continue;
    const id = notifyId(eventId, recipientId);
    const existing = await store.get('notifications', id);
    if (existing) continue;
    const doc = await store.setDoc('notifications', id, {
      eventId,
      recipientId,
      type,
      summary: summary || {},
      read: false,
      createdAt: new Date()
    });
    created.push(doc);
  }
  return created;
}

module.exports = { writeNotify, notifyId, roleRecipients };
