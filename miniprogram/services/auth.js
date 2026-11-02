/**
 * auth 云函数前端封装（AUTH-002/003/007、CL-004）。
 * 仅做调用与解包；admin 相关 action 由管理员页面调用。
 */

const { callFunction } = require('./cloud');

/** 登录：返回 { bound, memberId? } */
function login() {
  return callFunction('auth', 'auth.login');
}

/** 绑定一次性邀请凭证：返回 { memberId } */
function bindInvitation(token) {
  return callFunction('auth', 'auth.bindInvitation', { token });
}

/** 管理员发放邀请凭证：返回 { invitationId, token }（token 仅此一次展示） */
function issueInvitation(payload) {
  return callFunction('auth', 'auth.issueInvitation', payload);
}

/** 管理员撤销未使用凭证 */
function revokeInvitation(invitationId, reason) {
  return callFunction('auth', 'auth.revokeInvitation', { invitationId, reason });
}

function profile() {
  return callFunction('auth', 'auth.profile');
}

function submitJoinApplication(payload) {
  return callFunction('auth', 'auth.submitJoinApplication', payload);
}

function listJoinApplications() {
  return callFunction('auth', 'auth.listJoinApplications');
}

function approveJoinApplications(payload) {
  return callFunction('auth', 'auth.approveJoinApplications', payload);
}

function rejectJoinApplication(payload) {
  return callFunction('auth', 'auth.rejectJoinApplication', payload);
}

module.exports = {
  login,
  profile,
  bindInvitation,
  issueInvitation,
  revokeInvitation,
  submitJoinApplication,
  listJoinApplications,
  approveJoinApplications,
  rejectJoinApplication
};
