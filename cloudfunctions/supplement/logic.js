/**
 * supplement 云函数业务逻辑：已关闭活动的独立关联补充工作（SUP-001~005、CL-011）。
 * 行政录入补充需求（create），负责人承接后创建任务并发布（accept）。
 * 补充工作按自身生命周期处理，不改变原活动的关闭状态与完成时间。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  ACTIVITY_TYPE,
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MAJOR_CHANGE,
  TASK_CATEGORY,
  DELIVERABLES,
  TASK_MODE,
  TASK_PUBLISH,
  TASK_EXEC
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { writeNotify, roleRecipients } = require('./shared/notify');
const { buildForTask } = require('./shared/guidanceSnapshot');

function validCategory(c) {
  return Object.values(TASK_CATEGORY).indexOf(c) >= 0;
}
function validDeliverables(list) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every((d) => Object.values(DELIVERABLES).indexOf(d) >= 0)
  );
}
function validMode(m) {
  return Object.values(TASK_MODE).indexOf(m) >= 0;
}
function validQuota(q) {
  return Number.isInteger(q) && q >= 1;
}

/** 补充分派任务字段（与 task.createTask 的最小可发布子集一致）。 */
function parseTaskSpec(taskSpec) {
  if (!taskSpec || typeof taskSpec !== 'object') fail(CODES.GEN_INVALID, 'taskSpec required');
  const { name, category, deliverables } = taskSpec;
  if (!name) fail(CODES.GEN_INVALID, 'taskSpec.name required');
  if (!validCategory(category)) fail(CODES.GEN_INVALID, 'invalid category');
  if (!validDeliverables(deliverables)) fail(CODES.GEN_INVALID, 'invalid deliverables');
  const mode = taskSpec.mode === undefined ? TASK_MODE.ASSIGNED : taskSpec.mode;
  if (!validMode(mode)) fail(CODES.GEN_INVALID, 'invalid mode');
  const quota = taskSpec.quota === undefined ? 1 : taskSpec.quota;
  if (!validQuota(quota)) fail(CODES.GEN_INVALID, 'invalid quota');
  return { name, category, deliverables, mode, quota };
}

const actions = {
  /** SUP-001/003：行政录入补充需求，独立关联已关闭原活动，不重开原活动。 */
  'supplement.create': async (store, ctx, args) => {
    const directors = await roleRecipients(store, ['image_director']);
    return store.runTransaction(async (tx) => {
      const { originActivityId, requirement } = args || {};
      if (
        ['guidanceTypeId', 'guidanceTemplateId', 'guidanceSelectedBy', 'guidanceSelectedAt'].some(
          (key) => Object.prototype.hasOwnProperty.call(args || {}, key)
        )
      )
        fail(CODES.AUTH_DENIED, 'shooting guidance is managed by the image director');
      if (!originActivityId) fail(CODES.GEN_INVALID, 'originActivityId required');
      if (!requirement) fail(CODES.GEN_INVALID, 'requirement required');

      const origin = await tx.get('activities', originActivityId);
      if (!origin) fail(CODES.GEN_INVALID, 'origin activity not found');
      if (origin.closeStatus !== ACTIVITY_CLOSE.CLOSED) {
        fail(CODES.ACT_NOT_CLOSED, 'origin activity must be closed');
      }

      // 保留旧活动类型作为兼容值；由负责人安排时选择模板，不改原活动。
      const gType = origin.guidanceTypeId || null;
      if (gType) {
        const type = await tx.get('guidanceTypes', gType);
        if (!type) fail(CODES.GUIDE_TYPE_INVALID, 'guidance type not found');
      }

      const a = await tx.insert('activities', {
        type: ACTIVITY_TYPE.SUPPLEMENT,
        originActivityId,
        name: origin.name || null,
        mediaRequirement: requirement,
        guidanceTypeId: gType,
        reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW, // 待负责人承接（未承接不发布，US09-AC02）
        majorChangeStatus: MAJOR_CHANGE.NONE,
        closeStatus: ACTIVITY_CLOSE.OPEN,
        createdBy: ctx.memberId
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'supplement_create',
        objectType: 'activity',
        objectId: a._id,
        result: 'success',
        after: { type: ACTIVITY_TYPE.SUPPLEMENT, originActivityId, requirement }
      });
      await writeNotify(tx, {
        eventId: 'supplement-create:' + a._id,
        recipients: directors,
        type: 'supplement_created',
        summary: { activityId: a._id, activityName: a.name }
      });
      return { supplementActivityId: a._id };
    });
  },

  /** SUP-003/004：负责人承接并按 taskSpec 创建任务后立即发布；原活动须保持已关闭不构成障碍。 */
  'supplement.accept': async (store, ctx, args) => {
    const { supplementActivityId, taskSpec } = args || {};
    if (!supplementActivityId) fail(CODES.GEN_INVALID, 'supplementActivityId required');

    // CR004-FR-011：开放认领补充任务需通知全部有效干事；事务内不支持 where，事务外解析接收人。
    const wantsOpenClaim = !!taskSpec && taskSpec.mode === TASK_MODE.OPEN_CLAIM;
    const staffIds = wantsOpenClaim ? await roleRecipients(store, ['image_staff']) : [];

    return store.runTransaction(async (tx) => {
      const a = await tx.get('activities', supplementActivityId);
      if (!a) fail(CODES.GEN_INVALID, 'supplement activity not found');
      if (a.type !== ACTIVITY_TYPE.SUPPLEMENT) fail(CODES.GEN_INVALID, 'not a supplement activity');
      if (a.closeStatus !== ACTIVITY_CLOSE.OPEN)
        fail(CODES.ACT_NOT_EDITABLE, 'supplement activity ended');
      if (a.reviewStatus !== ACTIVITY_REVIEW.PENDING_REVIEW) {
        fail(CODES.ACT_BAD_STATE, 'supplement not awaiting accept');
      }

      // 原活动须保持已关闭（SUP-002）：既验证其仍关闭，也不改动其任何字段。
      const origin = await tx.get('activities', a.originActivityId);
      if (!origin || origin.closeStatus !== ACTIVITY_CLOSE.CLOSED) {
        fail(CODES.ACT_NOT_CLOSED, 'origin activity not closed');
      }

      const spec = parseTaskSpec(taskSpec);
      const now = new Date();

      await tx.update('activities', supplementActivityId, {
        reviewStatus: ACTIVITY_REVIEW.ACCEPTED,
        firstPublishedAt: now
      });

      const task = await tx.insert('tasks', {
        activityId: supplementActivityId,
        name: spec.name,
        category: spec.category,
        deliverables: spec.deliverables,
        mode: spec.mode,
        required: true,
        quota: spec.quota,
        status: TASK_EXEC.PENDING_ARRANGE,
        publishStatus: TASK_PUBLISH.PUBLISHED,
        firstPublishedAt: now,
        deliverOwnerId: null,
        createdBy: ctx.memberId
      });

      // 活动文档维护必要任务集合，自动关闭在事务内只需 doc 读取（R02）。
      const taskIds = Array.isArray(a.requiredTaskIds) ? a.requiredTaskIds.slice() : [];
      taskIds.push(task._id);
      await tx.update('activities', supplementActivityId, { requiredTaskIds: taskIds });

      // CR001-FR-025：补充摄影任务按自身类型匹配当前模板并固定快照。
      await buildForTask(tx, {
        task,
        activity: a,
        actorId: ctx.memberId,
        publishAction: 'supplement_accept'
      });

      // 与普通活动首次发布同一口径：仅开放认领任务通知全员（同一事务，失败则一并回滚）。
      if (spec.mode === TASK_MODE.OPEN_CLAIM) {
        await writeNotify(tx, {
          eventId: 'task_published:' + supplementActivityId,
          recipients: staffIds,
          type: 'task_published',
          summary: {
            activityId: supplementActivityId,
            activityName: a.name,
            taskIds: [task._id],
            taskNames: [spec.name]
          }
        });
      }

      await writeNotify(tx, {
        eventId: 'supplement-accept:' + supplementActivityId,
        recipients: [a.createdBy],
        type: 'supplement_accepted',
        summary: { supplementActivityId, originActivityId: a.originActivityId, taskId: task._id }
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'supplement_accept',
        objectType: 'activity',
        objectId: supplementActivityId,
        result: 'success',
        before: { reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW },
        after: { reviewStatus: ACTIVITY_REVIEW.ACCEPTED, taskId: task._id, taskSpec: spec }
      });

      return { taskId: task._id };
    });
  }
};

module.exports = { actions };
