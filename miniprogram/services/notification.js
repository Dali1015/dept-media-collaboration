/**
 * notify 云函数前端封装（NOTIFY-001、CL-008）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 当前成员的通知列表：返回 { items: [...] }。 */
function listNotifications() {
  return callFunction('notify', 'notify.list', {});
}

module.exports = { listNotifications };
