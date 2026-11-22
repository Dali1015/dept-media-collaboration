/**
 * notify 云函数业务逻辑：系统内通知查询（NOTIFY-001、CL-008）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 * 通知去重已在 writeNotify 以 eventId + recipientId 保证，本函数只做本人可见与排序。
 */

const { CODES, fail } = require('./shared/errors');

const actions = {
  /** NOTIFY-001、CL-008：仅返回当前成员自己的通知，按产生时间倒序，并附带未读计数。 */
  'notify.list': async (store, ctx) => {
    const raw = await store.find('notifications', { recipientId: ctx.memberId });
    raw.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const items = raw.map((n) => ({ ...n, read: !!n.read }));
    const unreadCount = items.filter((n) => !n.read).length;
    return { items, unreadCount };
  },

  /** 标记单条本人通知为已读（越权拒绝）。 */
  'notify.markRead': async (store, ctx, args) => {
    const { notificationId } = args || {};
    if (!notificationId) fail(CODES.GEN_INVALID, 'notificationId required');
    const doc = await store.get('notifications', notificationId);
    if (!doc) fail(CODES.GEN_INVALID, 'notification not found');
    if (doc.recipientId !== ctx.memberId) fail(CODES.AUTH_DENIED, 'forbidden');
    if (!doc.read) {
      await store.update('notifications', notificationId, { read: true, readAt: new Date() });
    }
    return { ok: true };
  },

  /** 将当前成员全部未读通知标记为已读。 */
  'notify.markAllRead': async (store, ctx) => {
    const items = await store.find('notifications', { recipientId: ctx.memberId });
    const unread = items.filter((n) => !n.read);
    const now = new Date();
    for (const n of unread) {
      await store.update('notifications', n._id, { read: true, readAt: now });
    }
    return { updated: unread.length };
  }
};

module.exports = { actions };
