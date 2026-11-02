/**
 * 鉴权中间件（T007）：openid → 有效绑定 → 成员 → 当前有效角色。
 * 单点保障：所有受保护 action 在进入业务前已确认身份与角色（NFR-001/007、宪章 IV）。
 */

const { BizError, CODES } = require('./errors');
const { MEMBER_STATUS, BINDING_STATUS } = require('./constants');
const { effectiveRoles } = require('./profile');

/** 依据 openid 解析当前上下文（纯函数，依赖注入 store，便于测试）。 */
async function resolveContext(store, openid) {
  if (!openid) throw new BizError(CODES.AUTH_NOT_BOUND, 'no openid');
  const bindings = await store.find('wechatBindings', { openid, status: BINDING_STATUS.ACTIVE });
  if (bindings.length === 0) throw new BizError(CODES.AUTH_NOT_BOUND, 'not bound');
  const binding = bindings[0];
  const member = await store.get('members', binding.memberId);
  if (!member) throw new BizError(CODES.AUTH_NOT_BOUND, 'member missing');
  if (member.status !== MEMBER_STATUS.ACTIVE)
    throw new BizError(CODES.AUTH_DISABLED, 'member disabled');
  return {
    openid,
    memberId: member._id,
    member,
    roles: await effectiveRoles(store, member),
    binding
  };
}

/** 判断 openid 是否已绑定（用于 login 返回绑定状态，不抛错）。 */
async function isBound(store, openid) {
  if (!openid) return false;
  const bindings = await store.find('wechatBindings', { openid, status: BINDING_STATUS.ACTIVE });
  return bindings.length > 0;
}

module.exports = { resolveContext, isBound };
