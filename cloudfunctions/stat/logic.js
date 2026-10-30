/**
 * stat 云函数业务逻辑：基础工作统计（STAT-001、CL-009、VIEW-001、NFR-007）。
 * 四类统计（活动/任务/完成率/参与）按北京时间自然月分组，先按权限裁剪授权数据再汇总。
 * 干事仅见本人参与，管理员无默认业务统计权（ACTION_ROLES 不授予）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const {
  ROLES,
  ACTIVITY_TYPE,
  ACTIVITY_CLOSE,
  TASK_PUBLISH,
  TASK_EXEC
} = require('./shared/constants');

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

/** 北京时间自然月 key（YYYY-MM）；显式 +8 小时，不依赖运行主机时区（CL-009、R15）。 */
function monthOf(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return null;
  const beijing = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return beijing.getUTCFullYear() + '-' + pad(beijing.getUTCMonth() + 1);
}

/** 某月内计入统计的执行任务（发布口径与完整汇总一致）。 */
function execTasksOfMonth(tasks, month) {
  return tasks.filter((t) => {
    if (t.required === false) return false;
    if (monthOf(t.firstPublishedAt) !== month) return false;
    return t.publishStatus === TASK_PUBLISH.PUBLISHED || t.publishStatus === TASK_PUBLISH.REMOVED;
  });
}

function isStaffOnly(roles) {
  return (
    roles.indexOf(ROLES.IMAGE_STAFF) >= 0 &&
    roles.indexOf(ROLES.IMAGE_DIRECTOR) < 0 &&
    roles.indexOf(ROLES.ADMIN_DEPARTMENT) < 0
  );
}

const actions = {
  /** STAT-001：按自然月返回活动/任务/完成率/参与四类结果；干事裁剪为仅本人参与。 */
  'stat.query': async (store, ctx, args) => {
    const month = (args && args.month) || monthOf(new Date());
    const roles = ctx.roles || [];

    const participants = await store.find('taskParticipants', {});

    // 干事：仅返回本人当月的成员—任务组合；不返回业务汇总（US10-AC03、VIEW-001、R15）。
    if (isStaffOnly(roles)) {
      const tasks = await store.find('tasks', {});
      const execTaskIds = {};
      execTasksOfMonth(tasks, month).forEach((t) => {
        execTaskIds[t._id] = true;
      });
      const ownTaskIds = {};
      participants.forEach((p) => {
        if (p.memberId === ctx.memberId && execTaskIds[p.taskId]) ownTaskIds[p.taskId] = true;
      });
      const pairs = Object.keys(ownTaskIds).length;
      return {
        activities: null,
        tasks: null,
        completionRate: null,
        participation: { pairs, members: pairs ? 1 : 0 }
      };
    }

    const activities = await store.find('activities', {});
    const tasks = await store.find('tasks', {});

    const actById = {};
    activities.forEach((a) => {
      actById[a._id] = a;
    });

    // 活动：按创建月、去重原活动（补充工作不增加活动数，CL-009）。
    const monthActivities = activities.filter(
      (a) => a.type !== ACTIVITY_TYPE.SUPPLEMENT && monthOf(a.createdAt) === month
    );
    const activityClosed = monthActivities.filter(
      (a) => a.closeStatus === ACTIVITY_CLOSE.CLOSED
    ).length;
    const activityCancelled = monthActivities.filter(
      (a) => a.closeStatus === ACTIVITY_CLOSE.CANCELLED
    ).length;
    const activityOpen = monthActivities.filter(
      (a) => a.closeStatus === ACTIVITY_CLOSE.OPEN
    ).length;

    // 任务：按首次发布月，仅已发布（含移出历史）且为执行任务（非纯汇总容器 required!==false）。
    const execTasks = execTasksOfMonth(tasks, month);

    const supplementCount = execTasks.filter(
      (t) => actById[t.activityId] && actById[t.activityId].type === ACTIVITY_TYPE.SUPPLEMENT
    ).length;
    // 取消任务：所属活动已取消且任务未完成（已完成的取消活动任务仍计完成事实）。
    const cancelledTaskCount = execTasks.filter((t) => {
      const a = actById[t.activityId];
      return !!a && a.closeStatus === ACTIVITY_CLOSE.CANCELLED && t.status !== TASK_EXEC.DONE;
    }).length;
    const removedTaskCount = execTasks.filter(
      (t) => t.publishStatus === TASK_PUBLISH.REMOVED
    ).length;

    // 完成率：分母排除「取消」与「移出范围」；分母为零不显示比例（EC-015）。
    const denominatorTasks = execTasks.filter((t) => {
      const a = actById[t.activityId];
      const isCancelled =
        !!a && a.closeStatus === ACTIVITY_CLOSE.CANCELLED && t.status !== TASK_EXEC.DONE;
      return !isCancelled && t.publishStatus !== TASK_PUBLISH.REMOVED;
    });
    const denominator = denominatorTasks.length;
    const completed = denominatorTasks.filter((t) => t.status === TASK_EXEC.DONE).length;
    const rate = denominator ? Math.round((completed / denominator) * 100) : null;

    // 参与：执行任务集合内「成员—任务组合」去重；历史参与（退出/移出/停用）保留（CL-009）。
    const execTaskIds = {};
    execTasks.forEach((t) => {
      execTaskIds[t._id] = true;
    });
    const pairKeys = {};
    const memberKeys = {};
    participants.forEach((p) => {
      if (!execTaskIds[p.taskId]) return;
      const key = p.taskId + ':' + p.memberId;
      if (pairKeys[key]) return;
      pairKeys[key] = true;
      memberKeys[p.memberId] = true;
    });

    return {
      activities: {
        total: monthActivities.length,
        open: activityOpen,
        closed: activityClosed,
        cancelled: activityCancelled
      },
      tasks: {
        total: execTasks.length,
        supplement: supplementCount,
        cancelled: cancelledTaskCount,
        removed: removedTaskCount
      },
      completionRate: { denominator, completed, rate },
      participation: {
        pairs: Object.keys(pairKeys).length,
        members: Object.keys(memberKeys).length
      }
    };
  }
};

module.exports = { actions };
