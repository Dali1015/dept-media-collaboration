/**
 * config 云函数业务逻辑：首位管理员受控初始化 + 基础配置维护（CL-016、CFG-001、R03）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  ROLES,
  DEPARTMENTS,
  DEPARTMENTS_LIST,
  MEMBER_STATUS,
  BINDING_STATUS,
  COLLECTIONS
} = require('./shared/constants');
const { bindingId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { environmentInfo } = require('./shared/envGuard');

// 首位管理员初始化守卫键：初始化一次后不再允许（CONF_ALREADY_INIT）。
const FIRST_ADMIN_KEY = 'firstAdminInitialized';

// CL-016 允许维护的基础配置键（部门名录 / 固定角色分配 / 凭证发放参数）。
// 不开放：任意角色创建、权限矩阵、审核链、自动关闭条件、统计公式。
const ALLOWED_CONFIG_KEYS = ['departments', 'fixedRoles', 'invitationDefaults'];

/** 首次初始化时创建缺失集合；集合已存在视为成功（CFG-001 部署引导）。 */
async function ensureCollections(store) {
  if (typeof store.createCollection !== 'function') return;
  for (const name of COLLECTIONS) {
    try {
      await store.createCollection(name);
    } catch (e) {
      const message = String((e && e.message) || e);
      if (!/exist|already|已存在/i.test(message)) throw e;
    }
  }
}

const actions = {
  /**
   * CFG-001、CL-016、R03：首位管理员受控初始化。
   * 仅接受部署时注入的 BOOTSTRAP_TOKEN（未配置则拒绝，fail-closed）；
   * 可指定已建档成员，也可直接创建首位管理员档案并绑定当前微信身份，避免“先有管理员才能建档”的死锁。
   */
  'config.initFirstAdmin': async (store, ctx, args) => {
    const { bootstrapToken, basis, memberId, name, department } = args || {};
    if (!basis) fail(CODES.GEN_INVALID, 'basis required');

    const expected = process.env.BOOTSTRAP_TOKEN;
    if (!expected || !bootstrapToken || bootstrapToken !== expected) {
      // R13：受控初始化被拒绝也留痕。
      try {
        await writeAudit(store, {
          actorId: null,
          roleAtOp: [],
          type: 'config_firstAdmin_denied',
          objectType: 'config',
          objectId: FIRST_ADMIN_KEY,
          result: 'denied',
          reason: CODES.AUTH_DENIED
        });
      } catch (auditErr) {
        // 审计失败不改变拒绝结果。
      }
      fail(CODES.AUTH_DENIED, 'bootstrap authorization required');
    }
    if (!ctx.openid) fail(CODES.AUTH_NOT_BOUND, 'no openid');

    // 首次环境初始化时按共享集合名录创建；已存在则忽略。
    await ensureCollections(store);

    return store.runTransaction(async (t) => {
      // 事务只支持 doc 操作：一次性守卫使用确定性文档 ID。
      const existing = await t.get('configs', FIRST_ADMIN_KEY);
      if (existing) fail(CODES.CONF_ALREADY_INIT, 'already initialized');

      const dept = department || DEPARTMENTS.OFFICE;
      if (DEPARTMENTS_LIST.indexOf(dept) < 0) fail(CODES.GEN_INVALID, 'invalid department');

      const now = new Date();
      let mid = memberId || null;
      let member;
      if (mid) {
        member = await t.get('members', mid);
        if (!member) fail(CODES.GEN_INVALID, 'member not found');
      } else {
        member = await t.insert('members', {
          name: name || '首位管理员',
          department: dept,
          roles: [ROLES.ADMIN],
          status: MEMBER_STATUS.ACTIVE
        });
        mid = member._id;
      }

      const roles = Array.isArray(member.roles) ? member.roles.slice() : [];
      if (roles.indexOf(ROLES.ADMIN) < 0) roles.push(ROLES.ADMIN);
      await t.update('members', mid, { roles, bindingOpenid: ctx.openid });
      await t.setDoc('wechatBindings', bindingId(ctx.openid), {
        memberId: mid,
        openid: ctx.openid,
        status: BINDING_STATUS.ACTIVE,
        issuedInvitationId: null,
        boundAt: now
      });
      await t.setDoc('configs', FIRST_ADMIN_KEY, {
        key: FIRST_ADMIN_KEY,
        value: {
          memberId: mid,
          basis,
          initializedBy: 'bootstrap-token',
          initializedOpenid: ctx.openid,
          initializedAt: now
        }
      });
      await writeAudit(t, {
        actorId: mid,
        roleAtOp: roles,
        type: 'config_firstAdmin',
        objectType: 'config',
        objectId: FIRST_ADMIN_KEY,
        result: 'success',
        after: { memberId: mid, basis }
      });
      return { memberId: mid };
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

/**
 * 006 T010：config.environmentInfo 项目自定义纯元数据探针（contracts/environment.md §2）。
 * 仅由 serve.makeMain 在请求内环境核验通过后调用；不经业务 store、成员解析与审计，
 * 不创建集合、不初始化管理员；不接受任何输入，返回恰为 5 个白名单字段，不含 openid/密钥/完整上下文。
 */
const probes = Object.freeze({
  'config.environmentInfo': (target, actualEnv) => environmentInfo(target, actualEnv)
});

module.exports = { actions, probes };
