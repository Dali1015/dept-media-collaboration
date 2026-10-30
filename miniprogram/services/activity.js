/**
 * activity 云函数前端封装（ACT-001~005、CL-011、VIEW-001）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 活动列表：返回 { activities: [...] }，字段已按角色裁剪。 */
function listActivities(filter) {
  return callFunction('activity', 'activity.list', { filter });
}

/** 新建活动：入参 name/form/time/place/host/mediaRequirement（及可选补充字段）。 */
function createActivity(payload) {
  return callFunction('activity', 'activity.createActivity', payload);
}

/** 编辑活动内容：入参 { activityId, fields }。 */
function updateActivity(activityId, fields) {
  return callFunction('activity', 'activity.updateActivity', { activityId, fields });
}

/** 提交审核。 */
function submitReview(activityId) {
  return callFunction('activity', 'activity.submitReview', { activityId });
}

/** 负责人审核决定：decision = accept/reject/need_more。 */
function reviewDecision(activityId, decision, reason) {
  return callFunction('activity', 'activity.reviewDecision', { activityId, decision, reason });
}

/** 行政提交重大变更复核：before/after 为变更前后字段片段。 */
function submitMajorChange(activityId, before, after, reason) {
  return callFunction('activity', 'activity.submitMajorChange', {
    activityId,
    before,
    after,
    reason
  });
}

/** 负责人复核重大变更：decision = approved/rejected。 */
function reviewMajorChange(activityId, decision, reason) {
  return callFunction('activity', 'activity.reviewMajorChange', { activityId, decision, reason });
}

/** 行政直接取消活动：入参 { activityId, reason }。 */
function cancelActivity(activityId, reason) {
  return callFunction('activity', 'activity.cancelActivity', { activityId, reason });
}

module.exports = {
  listActivities,
  createActivity,
  updateActivity,
  submitReview,
  reviewDecision,
  submitMajorChange,
  reviewMajorChange,
  cancelActivity
};
