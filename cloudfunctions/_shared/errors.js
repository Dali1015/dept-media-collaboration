/**
 * 错误码常量与统一响应包装（contracts/README.md 的错误码枚举）。
 * 前端只依赖稳定错误码提示，不依赖服务端本地文案（宪章 VI）。
 */

const CODES = {
  // AUTH_（身份/权限）
  AUTH_NOT_BOUND: 'AUTH_NOT_BOUND',
  AUTH_DENIED: 'AUTH_DENIED',
  AUTH_DISABLED: 'AUTH_DISABLED',
  // INV_（凭证）
  INV_USED: 'INV_USED',
  INV_EXPIRED: 'INV_EXPIRED',
  INV_REVOKED: 'INV_REVOKED',
  INV_UNVERIFIED: 'INV_UNVERIFIED',
  INV_ALREADY_BOUND: 'INV_ALREADY_BOUND',
  JOIN_ALREADY_BOUND: 'JOIN_ALREADY_BOUND',
  JOIN_STALE: 'JOIN_STALE',
  JOIN_TARGET_UNAVAILABLE: 'JOIN_TARGET_UNAVAILABLE',
  // ACT_（活动）
  ACT_NOT_EDITABLE: 'ACT_NOT_EDITABLE',
  ACT_BAD_STATE: 'ACT_BAD_STATE',
  ACT_NOT_ACCEPTED: 'ACT_NOT_ACCEPTED',
  ACT_NOT_CLOSED: 'ACT_NOT_CLOSED',
  // TASK_（任务）
  TASK_BAD_STATE: 'TASK_BAD_STATE',
  TASK_NOT_OPEN: 'TASK_NOT_OPEN',
  // CLAIM_（认领/退出）
  CLAIM_NO_QUOTA: 'CLAIM_NO_QUOTA',
  CLAIM_DUP: 'CLAIM_DUP',
  CLAIM_ALREADY_PENDING: 'CLAIM_ALREADY_PENDING',
  CLAIM_ENDED: 'CLAIM_ENDED',
  // DEL_（交付/审核）
  DEL_NO_OWNER: 'DEL_NO_OWNER',
  DEL_SELF_REVIEW: 'DEL_SELF_REVIEW',
  DEL_BAD_STATE: 'DEL_BAD_STATE',
  DEL_MISSING_FIELD: 'DEL_MISSING_FIELD',
  // CLOSE_（关闭）
  CLOSE_BLOCKED: 'CLOSE_BLOCKED',
  // CONF_（配置）
  CONF_BAD_KEY: 'CONF_BAD_KEY',
  CONF_ALREADY_INIT: 'CONF_ALREADY_INIT',
  CONF_BAD_ROLE: 'CONF_BAD_ROLE',
  // GUIDE_（拍摄指导，CR-001）
  GUIDE_TYPE_INVALID: 'GUIDE_TYPE_INVALID',
  GUIDE_TEMPLATE_INVALID: 'GUIDE_TEMPLATE_INVALID',
  GUIDE_MISSING_SAMPLE: 'GUIDE_MISSING_SAMPLE',
  GUIDE_BAD_STATE: 'GUIDE_BAD_STATE',
  GUIDE_NOT_MATCHED: 'GUIDE_NOT_MATCHED',
  GUIDE_ITEM_INVALID: 'GUIDE_ITEM_INVALID',
  // GEN_（通用）
  GEN_INVALID: 'GEN_INVALID',
  GEN_CONFLICT: 'GEN_CONFLICT',
  GEN_INTERNAL: 'GEN_INTERNAL'
};

/** 业务异常：携带稳定错误码，由云函数入口转换为统一响应。 */
class BizError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'BizError';
    this.code = code;
  }
}

/** 成功响应包装。 */
function ok(data) {
  return { ok: true, data: data === undefined ? {} : data };
}

/** 失败响应包装（不抛出，用于显式返回错误结果）。 */
function err(code, message) {
  return { ok: false, error: { code, message: message || code } };
}

/** 抛出业务异常（函数内用于中断流程，入口统一捕获）。 */
function fail(code, message) {
  throw new BizError(code, message);
}

module.exports = { CODES, BizError, ok, err, fail };
