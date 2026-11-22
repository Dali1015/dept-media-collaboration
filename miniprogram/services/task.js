/**
 * task 云函数前端封装（TASK-001~010、CL-001/002/003、VIEW-001）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 任务列表：返回 { tasks: [...] }，字段已按角色裁剪。 */
function listTasks(filter) {
  return callFunction('task', 'task.list', { filter });
}

/** 创建任务：category = photo/video/editing/composite，deliverables 为类别数组。 */
function createTask(payload) {
  return callFunction('task', 'task.createTask', payload);
}

/** 更新草稿任务（仅未发布草稿）。 */
function updateDraft(taskId, payload) {
  return callFunction('task', 'task.updateDraft', Object.assign({ taskId }, payload || {}));
}

/** 删除草稿任务（仅未发布草稿）。 */
function deleteDraft(taskId) {
  return callFunction('task', 'task.deleteDraft', { taskId });
}

/** 首次完整发布：一次发布完整必要集合。 */
function publishFirstFullSet(activityId, taskIds) {
  return callFunction('task', 'task.publishFirstFullSet', { activityId, taskIds });
}

/** 范围变更：added/removed 为任务 id 数组，整体生效。 */
function changeScope(activityId, added, removed, reason) {
  return callFunction('task', 'task.changeScope', { activityId, added, removed, reason });
}

/** 直接分派：asDeliverOwner 可选（首个成员自动成为交付责任人）。 */
function assignParticipant(taskId, memberId, asDeliverOwner) {
  return callFunction('task', 'task.assignParticipant', { taskId, memberId, asDeliverOwner });
}

/** 人员调整：移出/补员/更换交付责任人。 */
function adjustParticipant(taskId, opts) {
  return callFunction('task', 'task.adjustParticipant', Object.assign({ taskId }, opts || {}));
}

module.exports = {
  listTasks,
  createTask,
  updateDraft,
  deleteDraft,
  publishFirstFullSet,
  changeScope,
  assignParticipant,
  adjustParticipant
};
