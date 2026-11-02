/**
 * audit 云函数业务逻辑：审计查询（LOG-001~003、CL-010/015、NFR-005/007）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 * 只读：审计只追加不改写，本函数无任何 update/delete；干事无 audit 权限（AUTH_DENIED）。
 */

const { ROLES } = require('./shared/constants');
const { OBJECTS, cropDoc } = require('./shared/permission');

const OBJECT_VALUES = Object.values(OBJECTS);

/** 审计载荷按业务对象字段权限递归裁剪（R09：审计副本不得绕过 CL-010/NFR-007）。 */
function cropAuditPayload(roles, entry) {
  if (!entry.objectType || OBJECT_VALUES.indexOf(entry.objectType) < 0) return entry;
  const out = Object.assign({}, entry);
  ['before', 'after'].forEach((k) => {
    if (out[k] != null) out[k] = cropDoc(roles, out.objectType, out[k]);
  });
  return out;
}

// 安全配置类审计：仅管理员（身份/凭证/绑定/基础配置）可见（CL-010）。
const SECURITY_PREFIXES = ['auth_', 'member_', 'invitation_', 'wechat_', 'config_', 'join_'];

function isSecurityType(type) {
  return SECURITY_PREFIXES.some((p) => type.indexOf(p) === 0);
}

const actions = {
  /** LOG-001~003、CL-010/015：按时间/人/类型/对象查询，安全类仅管理员，业务类仅行政/负责人。 */
  'audit.query': async (store, ctx, args) => {
    const { time, actor, type, object } = args || {};
    const roles = ctx.roles || [];
    const isAdmin = roles.indexOf(ROLES.ADMIN) >= 0;
    const isBiz =
      roles.indexOf(ROLES.ADMIN_DEPARTMENT) >= 0 || roles.indexOf(ROLES.IMAGE_DIRECTOR) >= 0;

    let items = await store.find('auditLogs', {});
    if (actor) items = items.filter((l) => l.actorId === actor);
    if (type) items = items.filter((l) => l.type === type);
    if (object) items = items.filter((l) => l.objectId === object || l.objectType === object);
    if (time) {
      const from = time.from ? new Date(time.from) : null;
      const to = time.to ? new Date(time.to) : null;
      items = items.filter((l) => {
        const t = new Date(l.occurredAt);
        if (from && t < from) return false;
        if (to && t > to) return false;
        return true;
      });
    }

    // 按角色裁剪条目：安全类仅管理员，业务类仅行政/负责人（US08-AC05、CL-010）。
    items = items.filter((l) => (isSecurityType(l.type) ? isAdmin : isBiz));
    items.sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
    return {
      items: items
        .map((l) => cropDoc(roles, OBJECTS.AUDIT_LOG, l))
        .filter((x) => x != null)
        .map((l) => cropAuditPayload(roles, l))
    };
  }
};

module.exports = { actions };
