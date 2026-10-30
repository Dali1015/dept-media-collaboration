/**
 * notify 云函数业务逻辑：系统内通知查询（NOTIFY-001、CL-008）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 * 通知去重已在 writeNotify 以 eventId + recipientId 保证，本函数只做本人可见与排序。
 */

const actions = {
  /** NOTIFY-001、CL-008：仅返回当前成员自己的通知，按产生时间倒序。 */
  'notify.list': async (store, ctx) => {
    const items = await store.find('notifications', { recipientId: ctx.memberId });
    items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return { items };
  }
};

module.exports = { actions };
