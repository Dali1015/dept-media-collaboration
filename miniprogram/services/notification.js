/**
 * notify 云函数前端封装（NOTIFY-001、CL-008）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 当前成员的通知列表：返回 { items: [...], unreadCount }。 */
function listNotifications() {
  return callFunction('notify', 'notify.list', {});
}

/** 标记单条通知为已读。 */
function markRead(notificationId) {
  return callFunction('notify', 'notify.markRead', { notificationId });
}

/** 标记全部本人未读通知为已读。 */
function markAllRead() {
  return callFunction('notify', 'notify.markAllRead', {});
}

module.exports = { listNotifications, markRead, markAllRead };
