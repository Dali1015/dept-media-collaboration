/**
 * 云函数调用封装（统一解包 { ok, data, error }）。
 * 前端只依赖稳定错误码 code 提示，不接触 openid（由云函数平台注入）。
 */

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
  const res = await wx.cloud.callFunction({
    name,
    data: Object.assign({ action }, data || {})
  });
  return unwrap(res);
}

module.exports = { callFunction };
