/**
 * member 云函数前端封装（AUTH-001/006/007、CL-012/013）。
 * 管理员页面调用。
 */

const { callFunction } = require('./cloud');

/** 预建成员档案：入参 { name, department, roles } */
function createMember(payload) {
  return callFunction('member', 'member.createMember', payload);
}

/** 调整角色/部门：入参 { memberId, department?, roles? } */
function updateMember(payload) {
  return callFunction('member', 'member.updateMember', payload);
}

/** 停用成员：入参 { memberId, reason } */
function disableMember(memberId, reason) {
  return callFunction('member', 'member.disableMember', { memberId, reason });
}

/** 列举成员：入参 { filter? } */
function listMembers(filter) {
  return callFunction('member', 'member.listMembers', { filter });
}

module.exports = { createMember, updateMember, disableMember, listMembers };
