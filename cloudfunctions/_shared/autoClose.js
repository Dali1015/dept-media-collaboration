/**
 * 自动关闭判定共享 helper（T047/T048、CLOSE-001~005、NFR-004、R02）。
 * 由 close.judgeAutoClose 及 delivery/task 在业务事务内复用。
 *
 * 云开发事务只支持 doc 级操作（不支持 where）。因此：
 * - 活动文档维护 requiredTaskIds（任务创建/补充承接时追加）；
 * - 事务外可预先查询任务 ID 作为兜底（taskIds 入参），事务内只按 ID 读取文档；
 * - 为「安全」函数：不满足条件返回 { closed: false }，绝不抛业务异常。
 */

const {
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MAJOR_CHANGE,
  TASK_PUBLISH,
  TASK_EXEC
} = require('./constants');
const { writeAudit } = require('./audit');

function unionIds(a, b) {
  const out = [];
  const seen = {};
  for (const id of a || []) {
    if (id && !seen[id]) {
      seen[id] = true;
      out.push(id);
    }
  }
  for (const id of b || []) {
    if (id && !seen[id]) {
      seen[id] = true;
      out.push(id);
    }
  }
  return out;
}

/** 收集活动下的任务 ID（事务外使用；结果可传给 judgeAndClose 兜底）。 */
async function collectTaskIds(store, activityId) {
  const tasks = await store.find('tasks', { activityId });
  return tasks.map((t) => t._id);
}

async function judgeAndClose(store, activityId, taskIds, auditCtx) {
  const a = await store.get('activities', activityId);
  if (!a) return { closed: false };
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    return { closed: false };
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) return { closed: false };
  if (!a.firstPublishedAt) return { closed: false };
  if (a.majorChangeStatus === MAJOR_CHANGE.PENDING) return { closed: false };

  const ids = unionIds(Array.isArray(a.requiredTaskIds) ? a.requiredTaskIds : [], taskIds);
  if (ids.length === 0) return { closed: false };

  const published = [];
  for (const id of ids) {
    const t = await store.get('tasks', id);
    if (!t) return { closed: false };
    if (t.required === false) continue;
    if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) continue;
    published.push(t);
  }
  if (published.length === 0) return { closed: false };
  if (!published.every((t) => t.status === TASK_EXEC.DONE)) return { closed: false };

  await store.update('activities', activityId, {
    closeStatus: ACTIVITY_CLOSE.CLOSED,
    closedAt: new Date()
  });
  // R13：任何触发点的自动关闭都写独立审计，关键关闭可追溯（LOG-001/002、CL-015）。
  if (auditCtx) {
    await writeAudit(store, {
      actorId: auditCtx.actorId || null,
      roleAtOp: auditCtx.roleAtOp || [],
      type: 'activity_auto_close',
      objectType: 'activity',
      objectId: activityId,
      result: 'success',
      after: { closeStatus: ACTIVITY_CLOSE.CLOSED, source: auditCtx.source || null }
    });
  }
  return { closed: true };
}

module.exports = { judgeAndClose, collectTaskIds, unionIds };
