/**
 * 云函数调用封装（统一解包 { ok, data, error }）。
 * 前端只依赖稳定错误码 code 提示，不接触 openid（由云函数平台注入）。
 */
const sessionState = require('../utils/session-state');

function unwrap(res) {
  const r = res && res.result;
  if (r && r.ok) return r.data;
  const code = (r && r.error && r.error.code) || 'GEN_INTERNAL';
  const message = (r && r.error && r.error.message) || '调用失败';
  const err = new Error(message);
  err.code = code;
  throw err;
}

async function callFunction(name, action, data) {
  const identity = sessionState.identityKey(sessionState.state().profile);
  try {
    const res = await wx.cloud.callFunction({
      name,
      data: Object.assign({ action }, data || {})
    });
    return unwrap(res);
  } catch (error) {
    // 已切换身份时，不用旧请求的失败清除新会话。
    if (identity !== sessionState.identityKey(sessionState.state().profile)) throw error;
    if (
      ['AUTH_NOT_BOUND', 'AUTH_DISABLED'].includes(error.code) ||
      (action === 'auth.profile' && error.code === 'AUTH_DENIED')
    ) {
      if (sessionState.invalidate()) wx.reLaunch({ url: '/pages/login/login' });
    } else if (error.code === 'AUTH_DENIED') {
      sessionState.markStale();
    }
    throw error;
  }
}

module.exports = { callFunction };
