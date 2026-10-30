/**
 * 邀请凭证 token 工具（CL-004：凭证明文不入库不入日志）。
 * token 仅存 SHA-256 摘要；明文只经线下定向交付给被邀请人。
 */
const crypto = require('crypto');

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

module.exports = { hashToken, newToken };
