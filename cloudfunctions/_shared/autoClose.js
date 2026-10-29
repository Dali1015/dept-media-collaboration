/**
 * 自动关闭判定共享 helper（T047/T048、CLOSE-001~005、NFR-004）。
 * 由 close.judgeAutoClose 及 delivery/task 在业务事务内复用：
 * 判定「首次完整发布成功 + 已承接未取消 + 无待复核变更 + 有效必要集合非空且全审核完成」。
 * 为「安全」函数：不满足条件时返回 { closed: false }，绝不抛业务异常，
 * 以免在 delivery/task 事务内中断已完成的主流程。
 */

const {
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MAJOR_CHANGE,
  TASK_PUBLISH,
  TASK_EXEC
} = require('./constants');

async function judgeAndClose(store, activityId) {
  const a = await store.get('activities', activityId);
  if (!a) return { closed: false };
  // 已关闭或已取消为终态，不重复关闭。
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    return { closed: false };
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) return { closed: false };
  if (!a.firstPublishedAt) return { closed: false };
  if (a.majorChangeStatus === MAJOR_CHANGE.PENDING) return { closed: false };

  const tasks = await store.find('tasks', {
    activityId,
    required: true,
    publishStatus: TASK_PUBLISH.PUBLISHED
  });
  if (tasks.length === 0) return { closed: false };
  if (!tasks.every((t) => t.status === TASK_EXEC.DONE)) return { closed: false };

  await store.update('activities', activityId, {
    closeStatus: ACTIVITY_CLOSE.CLOSED,
    closedAt: new Date()
  });
  return { closed: true };
}

module.exports = { judgeAndClose };