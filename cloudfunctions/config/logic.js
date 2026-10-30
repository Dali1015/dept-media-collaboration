/**
 * config 云函数业务逻辑：首位管理员受控初始化 + 基础配置维护（CL-016、CFG-001）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const { ROLES } = require('./shared/constants');
const { writeAudit } = require('./shared/audit');

// 首位管理员初始化守卫键：初始化一次后不再允许（CONF_ALREADY_INIT）。
const FIRST_ADMIN_KEY = 'firstAdminInitialized';

// CL-016 允许维护的基础配置键（部门名录 / 固定角色分配 / 凭证发放参数）。
// 不开放：任意角色创建、权限矩阵、审核链、自动关闭条件、统计公式。
const ALLOWED_CONFIG_KEYS = ['departments', 'fixedRoles', 'invitationDefaults'];

const actions = {
  /** CFG-001、CL-016：首位管理员受控初始化（事务内一次性，防止并发重复初始化）。 */
  'config.initFirstAdmin': async (store, ctx, args) => {
    const { memberId, basis } = args || {};
    if (!memberId) fail(CODES.GEN_INVALID, 'memberId required');
    if (!basis) fail(CODES.GEN_INVALID, 'basis required');

    return store.runTransaction(async (t) => {
      // 事务只支持 doc 操作：一次性守卫使用确定性文档 ID。
      const existing = await t.get('configs', FIRST_ADMIN_KEY);
      if (existing) fail(CODES.CONF_ALREADY_INIT, 'already initialized');

      const member = await t.get('members', memberId);
      if (!member) fail(CODES.GEN_INVALID, 'member not found');

      const roles = Array.isArray(member.roles) ? member.roles.slice() : [];
      if (roles.indexOf(ROLES.ADMIN) < 0) roles.push(ROLES.ADMIN);
      await t.update('members', memberId, { roles });
      await t.setDoc('configs', FIRST_ADMIN_KEY, {
        key: FIRST_ADMIN_KEY,
        value: { memberId, basis, initializedAt: new Date() }
      });
      await writeAudit(t, {
        actorId: memberId,
        roleAtOp: roles,
        type: 'config_firstAdmin',
        objectType: 'config',
        objectId: FIRST_ADMIN_KEY,
        result: 'success',
        after: { memberId }
      });
      return {};
    });
  },

  /** CFG-001、CL-016：基础配置维护（仅白名单键，超出报 CONF_BAD_KEY）。 */
  'config.update': async (store, ctx, args) => {
    const { key, value, reason } = args || {};
    if (!key) fail(CODES.GEN_INVALID, 'key required');
    if (ALLOWED_CONFIG_KEYS.indexOf(key) < 0) fail(CODES.CONF_BAD_KEY, 'bad config key');

    const nextValue = value === undefined ? {} : value;
    const existing = await store.findOne('configs', { key });
    if (existing) {
      await store.update('configs', existing._id, { value: nextValue, updatedBy: ctx.memberId });
    } else {
      await store.insert('configs', { key, value: nextValue, updatedBy: ctx.memberId });
    }

    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'config_update',
      objectType: 'config',
      objectId: key,
      result: 'success',
      reason: reason || null,
      after: nextValue
    });
    return {};
  }
};

module.exports = { actions };