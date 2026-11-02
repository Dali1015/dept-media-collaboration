/**
 * 确定性文档 ID（R02）：事务只允许 doc 级操作，唯一性约束用确定性 ID + 单文档读写保证。
 * 云开发文档 ID 需为短字符串，这里统一用 SHA-256 前 32 位十六进制。
 */

const { hashToken } = require('./token');

function shortId(seed) {
  return hashToken(seed).slice(0, 32);
}

/** 成员—任务参与记录（同一任务同一成员只有一条当前记录，历史保存在 history 数组）。 */
function participantId(taskId, memberId) {
  return shortId('participant:' + taskId + ':' + memberId);
}

/** 微信绑定记录（同一 openid 只有一条当前绑定）。 */
function bindingId(openid) {
  return shortId('binding:' + openid);
}

function joinApplicationId(openid) {
  return shortId('join:' + openid);
}

function joinMemberId(applicationId) {
  return shortId('join-member:' + applicationId);
}

/** 邀请凭证记录（由 token 摘要派生，绑定事务内可直接按 ID 读取）。 */
function invitationId(tokenHash) {
  return shortId('invitation:' + tokenHash);
}

/** 退出申请记录（同一任务同一成员按序号递增，历史不覆盖）。 */
function exitRequestId(taskId, memberId, seq) {
  return shortId('exit:' + taskId + ':' + memberId + ':' + seq);
}

/** 提交版本记录（同一任务按版本序号递增）。 */
function submissionId(taskId, seq) {
  return shortId('submission:' + taskId + ':' + seq);
}

/** 未绑定微信身份的短期绑定码（同一 openid 只有一条）。 */
function bindCodeId(openid) {
  return shortId('bindcode:' + openid);
}

/** 个人自查记录（同一任务同一成员只有一条）。 */
function checkStateId(taskId, memberId) {
  return shortId('check:' + taskId + ':' + memberId);
}

module.exports = {
  participantId,
  bindingId,
  joinApplicationId,
  joinMemberId,
  invitationId,
  exitRequestId,
  submissionId,
  bindCodeId,
  checkStateId
};
