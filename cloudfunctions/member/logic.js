/**
 * member 云函数业务逻辑：成员档案预建、角色/部门调整、启停、列表（AUTH-001/006/007、CL-012/013/016）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  ROLES_LIST,
  DEPARTMENTS_LIST,
  MEMBER_STATUS,
  INVITATION_STATUS
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { effectiveRoles, OWNER_CONFIG_ID } = require('./shared/profile');

/** F1：成员是否为在职的有效管理员（只有 owner 保留 admin 有效角色）。 */
async function isActiveAdmin(store, member) {
  if (!member || member.status !== MEMBER_STATUS.ACTIVE) return false;
  return (await effectiveRoles(store, member)).indexOf('admin') >= 0;
}

function assertValidRoles(roles) {
  if (!Array.isArray(roles) || roles.length === 0) fail(CODES.CONF_BAD_ROLE, 'roles required');
  if (roles.indexOf('admin') >= 0) fail(CODES.AUTH_DENIED, 'administrator is bootstrap-only');
  for (const r of roles) {
    if (ROLES_LIST.indexOf(r) < 0) fail(CODES.CONF_BAD_ROLE, 'invalid role: ' + r);
  }
}

function assertValidDepartment(department) {
  if (DEPARTMENTS_LIST.indexOf(department) < 0)
    fail(CODES.CONF_BAD_ROLE, 'invalid department: ' + department);
}

/**
 * F12（PM 11-03 修订）：成员列表按角色排，同一角色内按加入时间（createdAt）从早到晚。
 * 代码/规格里没有现成的角色排序定义，按 PM 给的 owner > 管理员 > 干事，
 * 其余角色沿用 constants.ROLES 的声明顺序补位：
 *   owner（configs.firstAdminInitialized 记录的成员）> 系统管理员(admin) > 行政部成员
 *   > 影像部负责人 > 影像部干事 > 无角色。多角色成员按其中排位最高的角色计。
 */
const ROLE_RANK = ['admin', 'admin_department', 'image_director', 'image_staff'];

function roleRank(member, ownerId) {
  if (ownerId && member._id === ownerId) return 0;
  const ranks = (member.roles || []).map((r) => ROLE_RANK.indexOf(r)).filter((i) => i >= 0);
  return ranks.length ? 1 + Math.min.apply(null, ranks) : 1 + ROLE_RANK.length;
}

function joinedAt(member) {
  return new Date(member.createdAt).getTime() || 0;
}

async function sortMembers(store, members) {
  const config = await store.get('configs', OWNER_CONFIG_ID);
  const ownerId = config && config.value && config.value.memberId;
  return members
    .map((m) => ({ m, rank: roleRank(m, ownerId), t: joinedAt(m) }))
    .sort((a, b) => a.rank - b.rank || a.t - b.t)
    .map((x) => x.m);
}

const actions = {
  /** AUTH-001：管理员预建成员档案（字段见 data-model.md members）。 */
  'member.createMember': async (store, ctx, args) => {
    const { name, department, roles } = args || {};
    if (!name || !department || !roles) fail(CODES.GEN_INVALID, 'name/department/roles required');
    assertValidDepartment(department);
    assertValidRoles(roles);

    const member = await store.insert('members', {
      name,
      department,
      roles: roles.slice(),
      status: MEMBER_STATUS.ACTIVE
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'member_create',
      objectType: 'member',
      objectId: member._id,
      result: 'success',
      after: { name, department, roles }
    });
    return { memberId: member._id };
  },

  /** AUTH-006/007、CL-012/013：调整角色/部门；禁自提权（不许改自己的角色）。 */
  'member.updateMember': async (store, ctx, args) => {
    const { memberId, department, roles } = args || {};
    if (!memberId) fail(CODES.GEN_INVALID, 'memberId required');
    const member = await store.get('members', memberId);
    if (!member) fail(CODES.GEN_INVALID, 'member not found');

    const patch = {};
    if (department !== undefined) {
      assertValidDepartment(department);
      patch.department = department;
    }
    if (roles !== undefined) {
      assertValidRoles(roles);
      // CL-013：管理员不能借配置给自己提权/改角色。
      if (memberId === ctx.memberId) fail(CODES.AUTH_DENIED, 'cannot modify own roles');
      patch.roles = roles.slice();
    }

    if (Object.keys(patch).length === 0) fail(CODES.GEN_INVALID, 'nothing to update');
    await store.update('members', memberId, patch);
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'member_update',
      objectType: 'member',
      objectId: memberId,
      result: 'success',
      before: { department: member.department, roles: member.roles },
      after: patch
    });
    return {};
  },

  /** AUTH-007、CL-012：停用即时生效；撤销该成员未用凭证；不释放任务占位。 */
  'member.disableMember': async (store, ctx, args) => {
    const { memberId, reason } = args || {};
    if (!memberId) fail(CODES.GEN_INVALID, 'memberId required');
    const member = await store.get('members', memberId);
    if (!member) fail(CODES.GEN_INVALID, 'member not found');
    // F1（PM 11-03）：不能停用自己；不能停用最后一名在职管理员（owner），否则无人可审核/管理。
    if (memberId === ctx.memberId) fail(CODES.AUTH_DENIED, 'cannot disable self');
    if (await isActiveAdmin(store, member)) {
      const others = await store.find('members', { status: MEMBER_STATUS.ACTIVE });
      let remaining = 0;
      for (const m of others)
        if (m._id !== memberId && (await isActiveAdmin(store, m))) remaining++;
      if (remaining === 0) fail(CODES.AUTH_DENIED, 'cannot disable last active admin');
    }

    await store.update('members', memberId, {
      status: MEMBER_STATUS.DISABLED,
      disabledAt: new Date(),
      disabledReason: reason || null
    });

    const unused = await store.find('invitations', {
      targetMemberId: memberId,
      status: INVITATION_STATUS.UNUSED
    });
    for (const inv of unused) {
      await store.update('invitations', inv._id, {
        status: INVITATION_STATUS.REVOKED,
        revokedAt: new Date()
      });
    }

    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'member_disable',
      objectType: 'member',
      objectId: memberId,
      result: 'success',
      reason: reason || null,
      after: { status: MEMBER_STATUS.DISABLED, revokedInvitations: unused.length }
    });
    return {};
  },

  /** VIEW-001、CL-010：列举成员并依当前角色裁剪字段。 */
  'member.listMembers': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const members = await sortMembers(store, await store.find('members', filter));
    const cropped = members
      .map((m) => cropDoc(ctx.roles, OBJECTS.MEMBER, m))
      .filter((m) => m != null);
    return { members: cropped };
  }
};

module.exports = { actions };
