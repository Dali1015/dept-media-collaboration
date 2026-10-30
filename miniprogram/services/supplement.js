/**
 * supplement 云函数前端封装（SUP-001~005、CL-011）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 行政录入补充需求：入参 { originActivityId, requirement, guidanceTypeId? }。 */
function createSupplement(originActivityId, requirement, guidanceTypeId) {
  return callFunction('supplement', 'supplement.create', {
    originActivityId,
    requirement,
    guidanceTypeId
  });
}

/** 负责人承接并发布：入参 { supplementActivityId, taskSpec }，返回 { taskId }。 */
function acceptSupplement(supplementActivityId, taskSpec) {
  return callFunction('supplement', 'supplement.accept', { supplementActivityId, taskSpec });
}

module.exports = { createSupplement, acceptSupplement };
