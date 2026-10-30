/**
 * claim 云函数前端封装（TASK-005~008、CL-003/006/017、NFR-003）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 认领开放任务：返回 { participantId }（先到先得，名额在云端事务内分配）。 */
function claimTask(taskId) {
  return callFunction('claim', 'claim.claimTask', { taskId });
}

/** 申请退出：同一任务同一成员至多一件待审批，返回 { exitRequestId }。 */
function requestExit(taskId, reason) {
  return callFunction('claim', 'claim.requestExit', { taskId, reason });
}

/** 负责人审批退出：decision = approved/rejected（拒绝须 reason）。 */
function reviewExit(exitRequestId, decision, reason) {
  return callFunction('claim', 'claim.reviewExit', { exitRequestId, decision, reason });
}

/** R10：查询退出申请（默认传 status 过滤），供负责人从列表选择审批。 */
function listExitRequests(filter) {
  return callFunction('claim', 'claim.listExitRequests', { filter });
}

module.exports = { claimTask, requestExit, reviewExit, listExitRequests };
