/**
 * stat 云函数前端封装（STAT-001、CL-009）。
 * 只做调用与解包；越权由云函数拒绝，前端按错误码提示。
 */

const { callFunction } = require('./cloud');

/** 基础统计：入参 { month? }（YYYY-MM），返回 { activities, tasks, completionRate, participation }。 */
function queryStats(month) {
  return callFunction('stat', 'stat.query', { month });
}

module.exports = { queryStats };
