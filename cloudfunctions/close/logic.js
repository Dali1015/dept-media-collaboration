/**
 * close 云函数业务逻辑：根据必要任务自动关闭活动。
 * 关联：CLOSE-001~005、CL-006、CL-011、NFR-004。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const { judgeAndClose, collectTaskIds } = require('./shared/autoClose');

const actions = {
  /** CLOSE-001/003、NFR-004：事务内判定并落库；不满足返回 { closed: false }，不抛业务异常。 */
  'close.judgeAutoClose': async (store, ctx, args) => {
    const { activityId } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');

    // 事务只支持 doc 操作：任务 ID 在事务外查询，事务内按 ID 读取并重验。
    const taskIds = await collectTaskIds(store, activityId);
    let result = { closed: false };
    await store.runTransaction(async (tx) => {
      result = await judgeAndClose(tx, activityId, taskIds, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        source: 'close.judgeAutoClose'
      });
    });
    return result;
  }
};

module.exports = { actions };
