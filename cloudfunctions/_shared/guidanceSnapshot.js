/**
 * CR-001 任务指导快照生成（002-shooting-guidance-mvp）。
 * 在任务首次发布事务内调用；只做 doc 级读取与写入，保证快照与发布同成功/同失败。
 */

const {
  TASK_CATEGORY,
  DELIVERABLES,
  GUIDANCE_TYPE_STATUS,
  GUIDANCE_TEMPLATE_STATUS,
  GUIDANCE_MATCH_REASON
} = require('./constants');
const { CODES, fail } = require('./errors');

/** 摄影任务及明确包含摄影工作的整体/混合任务适用摄影指导（CR001-FR-007）。 */
function isApplicable(task) {
  if (!task) return false;
  if (task.category === TASK_CATEGORY.PHOTO) return true;
  return (
    task.category === TASK_CATEGORY.COMPOSITE &&
    Array.isArray(task.deliverables) &&
    task.deliverables.indexOf(DELIVERABLES.PHOTO) >= 0
  );
}

function copyFrames(template) {
  const frames = (template.frames || []).slice().sort((a, b) => a.order - b.order);
  return frames.map((f) => ({
    frameId: f.frameId,
    order: f.order,
    title: f.title,
    description: f.description,
    samples: (f.samples || []).map((s) => ({
      sampleId: s.sampleId,
      fileId: s.fileId,
      sourceNote: s.sourceNote || null
    })),
    checklistItems: (f.checklistItems || []).map((c) => ({ itemId: c.itemId, text: c.text }))
  }));
}

async function save(tx, snapshot) {
  await tx.setDoc('taskGuidanceSnapshots', snapshot.taskId, snapshot);
  return snapshot;
}

/**
 * 为一个任务生成快照（仅适用任务）。
 * 无类型/无启用/类型停用时写 matched:false + reason，发布仍继续（CR001-FR-009）。
 */
async function buildForTask(tx, { task, activity, actorId, publishAction }) {
  if (!isApplicable(task)) return null;

  if (activity.guidanceTemplateId) {
    const selected = await tx.get('guidanceTemplates', activity.guidanceTemplateId);
    const type = await tx.get('guidanceTypes', activity.guidanceTypeId);
    const enabled = await tx.get('guidanceEnabled', activity.guidanceTypeId);
    if (
      !selected ||
      selected.status !== GUIDANCE_TEMPLATE_STATUS.ENABLED ||
      selected.typeId !== activity.guidanceTypeId ||
      !type ||
      type.status !== GUIDANCE_TYPE_STATUS.ACTIVE ||
      !enabled ||
      enabled.templateId !== selected._id
    ) {
      fail(CODES.GUIDE_BAD_STATE, 'selected guidance template is no longer enabled; select again');
    }
  }

  const snapshot = {
    taskId: task._id,
    activityId: task.activityId,
    applicable: true,
    matched: false,
    reason: null,
    typeId: activity.guidanceTypeId || null,
    typeName: null,
    templateId: null,
    templateName: null,
    templateVersion: null,
    frames: [],
    checklistItems: [],
    publishedAt: new Date(),
    generatedBy: actorId,
    publishAction
  };

  if (!activity.guidanceTypeId) {
    snapshot.reason = GUIDANCE_MATCH_REASON.NO_TYPE;
    return save(tx, snapshot);
  }

  const type = await tx.get('guidanceTypes', activity.guidanceTypeId);
  snapshot.typeName = type ? type.name : null;
  if (!type || type.status !== GUIDANCE_TYPE_STATUS.ACTIVE) {
    snapshot.reason = GUIDANCE_MATCH_REASON.TYPE_DISABLED;
    return save(tx, snapshot);
  }

  const enabled = await tx.get('guidanceEnabled', activity.guidanceTypeId);
  if (!enabled || !enabled.templateId) {
    snapshot.reason = GUIDANCE_MATCH_REASON.NO_ENABLED_TEMPLATE;
    return save(tx, snapshot);
  }

  const template = await tx.get('guidanceTemplates', enabled.templateId);
  if (!template || template.status !== GUIDANCE_TEMPLATE_STATUS.ENABLED) {
    snapshot.reason = GUIDANCE_MATCH_REASON.NO_ENABLED_TEMPLATE;
    return save(tx, snapshot);
  }

  snapshot.matched = true;
  snapshot.templateId = template._id;
  snapshot.templateName = template.name || null;
  snapshot.templateVersion = template.version || 1;
  snapshot.frames = copyFrames(template);
  snapshot.checklistItems = snapshot.frames.reduce(
    (acc, f) => acc.concat(f.checklistItems.map((c) => ({ itemId: c.itemId, text: c.text }))),
    []
  );
  return save(tx, snapshot);
}

module.exports = { isApplicable, buildForTask };
