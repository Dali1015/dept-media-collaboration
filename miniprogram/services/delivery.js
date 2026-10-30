/**
 * delivery 云函数前端封装（DEL-001~006、CL-005/013/014）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 反馈进度/异常：status 仅交付责任人可改任务级执行状态。 */
function reportProgress(taskId, status, anomaly) {
  return callFunction('delivery', 'delivery.reportProgress', { taskId, status, anomaly });
}

/** R10：查询提交版本（含最终提交的贡献快照），供负责人从列表选择审核。 */
function listSubmissions(filter) {
  return callFunction('delivery', 'delivery.listSubmissions', { filter });
}

/** R12：活动取消/关闭后登记历史贡献事实（不恢复执行）。 */
function appendHistoricalContribution(taskId, contributorId, content, note) {
  return callFunction('delivery', 'delivery.appendHistoricalContribution', {
    taskId,
    contributorId,
    content,
    note
  });
}

/** 提交个人贡献：content 为成果说明/位置对象。 */
function submitContribution(taskId, content) {
  return callFunction('delivery', 'delivery.submitContribution', { taskId, content });
}

/** 交付责任人最终提交，进入审核链。 */
function finalSubmit(taskId) {
  return callFunction('delivery', 'delivery.finalSubmit', { taskId });
}

/** 负责人审核交付物：result = approve/reject（退回须 reason）。 */
function reviewDeliverable(submissionId, result, reason) {
  return callFunction('delivery', 'delivery.reviewDeliverable', { submissionId, result, reason });
}

/** 负责人登记老师线下终审：conclusion = passed/failed。 */
function registerTeacherReview(submissionId, teacherName, actualReviewAt, conclusion, basis) {
  return callFunction('delivery', 'delivery.registerTeacherReview', {
    submissionId,
    teacherName,
    actualReviewAt,
    conclusion,
    basis
  });
}

module.exports = {
  reportProgress,
  listSubmissions,
  appendHistoricalContribution,
  submitContribution,
  finalSubmit,
  reviewDeliverable,
  registerTeacherReview
};
