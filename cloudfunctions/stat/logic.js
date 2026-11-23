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

function shiftMonth(monthStr, delta) {
  const parts = String(monthStr || '').split('-');
  const y = Number(parts[0]) || 2026;
  const m = (Number(parts[1]) || 1) - 1 + delta;
  const d = new Date(Date.UTC(y, m, 1));
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1);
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

/** 严格只汇总当前成员本人参与的任务，绝不读取他人或全局业务数字。 */
function buildPersonalArchive(memberId, tasks, activities, participants, month) {
  const actById = {};
  (activities || []).forEach((a) => {
    actById[a._id] = a;
  });
  const partByTask = {};
  (participants || []).forEach((p) => {
    if (p.memberId !== memberId) return;
    if (!partByTask[p.taskId]) partByTask[p.taskId] = p;
  });
  const ownTasks = (tasks || []).filter(
    (t) =>
      partByTask[t._id] &&
      t.required !== false &&
      (t.publishStatus === TASK_PUBLISH.PUBLISHED || t.publishStatus === TASK_PUBLISH.REMOVED)
  );
  const monthPairs = ownTasks.filter((t) => monthOf(t.firstPublishedAt) === month).length;
  const completedTasks = ownTasks.filter((t) => t.status === TASK_EXEC.DONE).length;
  const categories = { photo: 0, video: 0, editing: 0, composite: 0 };
  let deliverOwnerCount = 0;
  ownTasks.forEach((t) => {
    if (t.category && Object.prototype.hasOwnProperty.call(categories, t.category)) {
      categories[t.category] += 1;
    }
    const p = partByTask[t._id];
    if (t.deliverOwnerId === memberId || (p && p.isDeliverOwner)) deliverOwnerCount += 1;
  });

  const badges = [];
  if (ownTasks.length >= 1) {
    badges.push({ id: 'first_shot', title: '首次出勤', desc: '已完成融媒任务上岗打卡' });
  }
  if (completedTasks >= 3) {
    badges.push({
      id: 'reliable',
      title: '靠谱交付',
      desc: '累计完成 ' + completedTasks + ' 项任务'
    });
  }
  if (deliverOwnerCount >= 1) {
    badges.push({
      id: 'lead_owner',
      title: '主责担当',
      desc: '担任过 ' + deliverOwnerCount + ' 次交付责任人'
    });
  }
  if (categories.photo + categories.composite >= 3) {
    badges.push({ id: 'shutter', title: '快门先锋', desc: '多次承担现场摄影记录' });
  }
  if (categories.video + categories.editing >= 2) {
    badges.push({ id: 'motion', title: '影像剪辑手', desc: '多次承担摄像或成片剪辑' });
  }

  const recentTasks = ownTasks
    .slice()
    .sort((a, b) => {
      const ta = new Date(a.firstPublishedAt || a.createdAt || 0).getTime() || 0;
      const tb = new Date(b.firstPublishedAt || b.createdAt || 0).getTime() || 0;
      return tb - ta;
    })
    .slice(0, 20)
    .map((t) => {
      const act = actById[t.activityId];
      const p = partByTask[t._id];
      return {
        taskId: t._id,
        name: t.name || '',
        activityName: act ? act.name || '' : '',
        activityTime: act ? act.time || '' : '',
        category: t.category || '',
        status: t.status || '',
        isDeliverOwner: !!(t.deliverOwnerId === memberId || (p && p.isDeliverOwner))
      };
    });

  return {
    monthPairs,
    totalTasks: ownTasks.length,
    completedTasks,
    categories,
    deliverOwnerCount,
    badges,
    recentTasks
  };
}

function computeMonthMetrics(activities, tasks, participants, month) {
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
  const activityOpen = monthActivities.filter((a) => a.closeStatus === ACTIVITY_CLOSE.OPEN).length;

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
  const removedTaskCount = execTasks.filter((t) => t.publishStatus === TASK_PUBLISH.REMOVED).length;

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

const actions = {
  /** STAT-001：按自然月返回活动/任务/完成率/参与四类结果；干事裁剪为仅本人参与及个人档案。 */
  'stat.query': async (store, ctx, args) => {
    const month = (args && args.month) || monthOf(new Date());
    const roles = ctx.roles || [];

    const [participants, activities, tasks] = await Promise.all([
      store.find('taskParticipants', {}),
      store.find('activities', {}),
      store.find('tasks', {})
    ]);

    // 干事：仅返回本人当月的成员—任务组合与本人履历；不返回业务汇总（US10-AC03、VIEW-001、R15）。
    if (isStaffOnly(roles)) {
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
        participation: { pairs, members: pairs ? 1 : 0 },
        personalArchive: buildPersonalArchive(ctx.memberId, tasks, activities, participants, month)
      };
    }

    const current = computeMonthMetrics(activities, tasks, participants, month);
    const prevM = shiftMonth(month, -1);
    const prevMetrics = computeMonthMetrics(activities, tasks, participants, prevM);
    const prevMonth = {
      month: prevM,
      activitiesTotal: prevMetrics.activities.total,
      tasksTotal: prevMetrics.tasks.total,
      rate: prevMetrics.completionRate.rate,
      rateDelta:
        current.completionRate.rate !== null && prevMetrics.completionRate.rate !== null
          ? current.completionRate.rate - prevMetrics.completionRate.rate
          : null
    };

    const trend = [];
    for (let offset = -5; offset <= 0; offset++) {
      const mStr = shiftMonth(month, offset);
      const metrics =
        offset === 0 ? current : computeMonthMetrics(activities, tasks, participants, mStr);
      trend.push({
        month: mStr,
        label: Number(mStr.split('-')[1]) + '月',
        activities: metrics.activities.total,
        tasks: metrics.tasks.total,
        completed: metrics.completionRate.completed,
        rate: metrics.completionRate.rate
      });
    }

    const personalArchive =
      roles.indexOf(ROLES.IMAGE_STAFF) >= 0
        ? buildPersonalArchive(ctx.memberId, tasks, activities, participants, month)
        : null;

    return {
      ...current,
      prevMonth,
      trend,
      personalArchive
    };
  }
};

module.exports = { actions };
