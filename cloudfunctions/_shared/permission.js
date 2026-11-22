/**
 * 权限矩阵：角色 × 对象 × 字段（CL-010、CL-013、NFR-007）。
 * 单一管理员不自动获得业务数据权限；兼任角色合并显式权限；自审由交付处理层单独禁止。
 * 本模块为纯函数，供 `_shared/auth` 与各云函数复用，且由 `tests/unit/permission.test.js` 锁定。
 */

const { ROLES } = require('./constants');

const OBJECTS = {
  MEMBER: 'member',
  INVITATION: 'invitation',
  WECHAT_BINDING: 'wechatBinding',
  ACTIVITY: 'activity',
  ACTIVITY_DECISION: 'activityDecision',
  TASK: 'task',
  TASK_PARTICIPANT: 'taskParticipant',
  EXIT_REQUEST: 'exitRequest',
  SUBMISSION: 'submission',
  TEACHER_REVIEW: 'teacherReview',
  AUDIT_LOG: 'auditLog',
  NOTIFICATION: 'notification',
  CONFIG: 'config',
  GUIDANCE_TYPE: 'guidanceType',
  GUIDANCE_TEMPLATE: 'guidanceTemplate',
  GUIDANCE_SNAPSHOT: 'guidanceSnapshot',
  TASK_CHECK: 'taskCheck'
};

// 原始素材位置字段（CL-010：行政与干事不默认读取原始素材位置）
const MATERIAL_LOCATION_FIELDS = ['content.location', 'content.rawUrl', 'content.storageUrl'];

// 每个角色 × 对象的字段可见规格：
//   '*'            全字段
//   [..]           白名单字段
//   { minus: [...]} 除指定字段外全可见
//   null           无访问
const MATRIX = {
  [OBJECTS.MEMBER]: {
    [ROLES.ADMIN]: '*',
    [ROLES.ADMIN_DEPARTMENT]: [
      'name',
      'department',
      'roles',
      'status',
      'disabledAt',
      'disabledReason'
    ],
    [ROLES.IMAGE_DIRECTOR]: ['_id', 'name', 'department', 'roles', 'status'],
    [ROLES.IMAGE_STAFF]: ['name', 'department']
  },
  [OBJECTS.INVITATION]: {
    [ROLES.ADMIN]: '*',
    [ROLES.ADMIN_DEPARTMENT]: null,
    [ROLES.IMAGE_DIRECTOR]: null,
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.WECHAT_BINDING]: {
    [ROLES.ADMIN]: '*',
    [ROLES.ADMIN_DEPARTMENT]: null,
    [ROLES.IMAGE_DIRECTOR]: null,
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.ACTIVITY]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: [
      'name',
      'time',
      'place',
      'shootingFocus',
      'mediaRequirement',
      'closeStatus'
    ]
  },
  [OBJECTS.ACTIVITY_DECISION]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.TASK]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    // R06：干事需要对象标识与责任标记才能执行认领/退出/交付；不放开敏感字段。
    [ROLES.IMAGE_STAFF]: [
      '_id',
      'activityId',
      'name',
      'category',
      'deliverables',
      'mode',
      'quota',
      'status',
      'publishStatus',
      'deliverOwnerId'
    ]
  },
  [OBJECTS.TASK_PARTICIPANT]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: ['taskId', 'memberId', 'state', 'isDeliverOwner']
  },
  [OBJECTS.EXIT_REQUEST]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: ['taskId', 'memberId', 'status', 'reason', 'decidedAt'],
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: ['taskId', 'memberId', 'status', 'reason']
  },
  [OBJECTS.SUBMISSION]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: { minus: MATERIAL_LOCATION_FIELDS },
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: { minus: MATERIAL_LOCATION_FIELDS }
  },
  [OBJECTS.TEACHER_REVIEW]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: { minus: ['basis'] },
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.AUDIT_LOG]: {
    [ROLES.ADMIN]: '*', // 仅管理员可见安全配置类审计，具体条目在查询层按 type 裁剪
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.NOTIFICATION]: {
    [ROLES.ADMIN]: '*',
    [ROLES.ADMIN_DEPARTMENT]: '*',
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: '*'
  },
  [OBJECTS.CONFIG]: {
    [ROLES.ADMIN]: '*',
    [ROLES.ADMIN_DEPARTMENT]: null,
    [ROLES.IMAGE_DIRECTOR]: null,
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.GUIDANCE_TYPE]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: ['_id', 'name', 'status'],
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.GUIDANCE_TEMPLATE]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: null,
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: null
  },
  [OBJECTS.GUIDANCE_SNAPSHOT]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: [
      'taskId',
      'applicable',
      'matched',
      'reason',
      'typeId',
      'typeName',
      'templateName',
      'templateVersion',
      'publishedAt'
    ],
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: '*'
  },
  [OBJECTS.TASK_CHECK]: {
    [ROLES.ADMIN]: null,
    [ROLES.ADMIN_DEPARTMENT]: null,
    [ROLES.IMAGE_DIRECTOR]: '*',
    [ROLES.IMAGE_STAFF]: ['taskId', 'memberId', 'checks', 'updatedAt']
  }
};

// 写/业务 action 所需角色（contracts/README.md「前置权限」）。任一命中即通过（兼任合并）。
const ACTION_ROLES = {
  'auth.profile': [ROLES.ADMIN, ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF],
  'auth.issueInvitation': [ROLES.ADMIN],
  'auth.revokeInvitation': [ROLES.ADMIN],
  'auth.rebind': [ROLES.ADMIN],
  'auth.listJoinApplications': [ROLES.ADMIN],
  'auth.approveJoinApplications': [ROLES.ADMIN],
  'auth.rejectJoinApplication': [ROLES.ADMIN],
  'member.createMember': [ROLES.ADMIN],
  'member.updateMember': [ROLES.ADMIN],
  'member.disableMember': [ROLES.ADMIN],
  // 负责人/行政需要按姓名选择执行成员（分派、补员、退出审批展示），字段仍按矩阵裁剪。
  'member.listMembers': [ROLES.ADMIN, ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR],
  'activity.list': [ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR],
  'activity.createActivity': [ROLES.ADMIN_DEPARTMENT],
  'activity.updateActivity': [ROLES.ADMIN_DEPARTMENT],
  'activity.submitReview': [ROLES.ADMIN_DEPARTMENT],
  'activity.submitMajorChange': [ROLES.ADMIN_DEPARTMENT],
  'activity.cancelActivity': [ROLES.ADMIN_DEPARTMENT],
  'activity.reviewDecision': [ROLES.IMAGE_DIRECTOR],
  'activity.reviewMajorChange': [ROLES.IMAGE_DIRECTOR],
  'activity.selectGuidanceTemplate': [ROLES.IMAGE_DIRECTOR],
  'task.list': [ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF],
  'task.createTask': [ROLES.IMAGE_DIRECTOR],
  'task.updateDraft': [ROLES.IMAGE_DIRECTOR],
  'task.deleteDraft': [ROLES.IMAGE_DIRECTOR],
  'task.publishFirstFullSet': [ROLES.IMAGE_DIRECTOR],
  'task.changeScope': [ROLES.IMAGE_DIRECTOR],
  'task.assignParticipant': [ROLES.IMAGE_DIRECTOR],
  'task.adjustParticipant': [ROLES.IMAGE_DIRECTOR],
  'claim.claimTask': [ROLES.IMAGE_STAFF],
  'claim.requestExit': [ROLES.IMAGE_STAFF],
  'claim.reviewExit': [ROLES.IMAGE_DIRECTOR],
  'claim.listExitRequests': [ROLES.IMAGE_DIRECTOR, ROLES.ADMIN_DEPARTMENT],
  'delivery.listSubmissions': [ROLES.IMAGE_DIRECTOR, ROLES.ADMIN_DEPARTMENT],
  'delivery.appendHistoricalContribution': [ROLES.IMAGE_DIRECTOR],
  'delivery.reportProgress': [ROLES.IMAGE_STAFF],
  'delivery.submitContribution': [ROLES.IMAGE_STAFF],
  'delivery.finalSubmit': [ROLES.IMAGE_STAFF],
  'delivery.reviewDeliverable': [ROLES.IMAGE_DIRECTOR],
  'delivery.registerTeacherReview': [ROLES.IMAGE_DIRECTOR],
  'supplement.create': [ROLES.ADMIN_DEPARTMENT],
  'supplement.accept': [ROLES.IMAGE_DIRECTOR],
  'guidance.createType': [ROLES.IMAGE_DIRECTOR],
  'guidance.listTypes': [ROLES.IMAGE_DIRECTOR],
  'guidance.saveTemplate': [ROLES.IMAGE_DIRECTOR],
  'guidance.listTemplates': [ROLES.IMAGE_DIRECTOR],
  'guidance.enableTemplate': [ROLES.IMAGE_DIRECTOR],
  'guidance.disableTemplate': [ROLES.IMAGE_DIRECTOR],
  'guidance.taskGuidance': [ROLES.IMAGE_STAFF, ROLES.IMAGE_DIRECTOR, ROLES.ADMIN_DEPARTMENT],
  'guidance.setCheck': [ROLES.IMAGE_STAFF],
  'stat.query': [ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF],
  'config.initFirstAdmin': [],
  'config.update': [ROLES.ADMIN],
  'notify.list': [ROLES.ADMIN, ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF],
  'notify.markRead': [ROLES.ADMIN, ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR, ROLES.IMAGE_STAFF],
  'notify.markAllRead': [
    ROLES.ADMIN,
    ROLES.ADMIN_DEPARTMENT,
    ROLES.IMAGE_DIRECTOR,
    ROLES.IMAGE_STAFF
  ],
  'audit.query': [ROLES.ADMIN, ROLES.ADMIN_DEPARTMENT, ROLES.IMAGE_DIRECTOR],
  'close.judgeAutoClose': [ROLES.IMAGE_DIRECTOR, ROLES.ADMIN_DEPARTMENT]
};

function hasRole(roles, role) {
  return Array.isArray(roles) && roles.indexOf(role) >= 0;
}
function isAdmin(roles) {
  return hasRole(roles, ROLES.ADMIN);
}
function isImageDirector(roles) {
  return hasRole(roles, ROLES.IMAGE_DIRECTOR);
}
function isAdminDepartment(roles) {
  return hasRole(roles, ROLES.ADMIN_DEPARTMENT);
}
function isImageStaff(roles) {
  return hasRole(roles, ROLES.IMAGE_STAFF);
}

/** 校验某个 action 是否被 roles 允许（兼任合并，任一角色命中即通过）。 */
function canAccessAction(roles, action) {
  const allowed = ACTION_ROLES[action];
  if (!allowed || allowed.length === 0) return false;
  return allowed.some((r) => hasRole(roles, r));
}

/** 取最大可见字段规格（按角色优先级；无匹配返回 null）。 */
function getVisibleSpec(roles, objectType) {
  const table = MATRIX[objectType];
  if (!table) return null;
  let best = null;
  for (const r of roles || []) {
    const spec = table[r];
    if (spec === '*') return '*';
    if (Array.isArray(spec)) {
      best = best ? union(best, spec) : spec.slice();
    } else if (spec && typeof spec === 'object') {
      best = best || {}; // minus 类型取最多可见（无 minus 即全可见）
      if (!('minus' in spec)) return '*';
      // 多个 minus 规格合并为交集（去掉更多的隐藏限制），此处取第一个 minus 即可满足 V1
      if (!best.minus) best = spec;
    } else if (spec === null) {
      // 显式拒绝非最高优先级；仅当尚无任何可见时保持 null
    }
  }
  return best;
}

function union(a, b) {
  const set = a.slice();
  b.forEach((x) => {
    if (set.indexOf(x) < 0) set.push(x);
  });
  return set;
}

/**
 * 返回可见字段规格：
 *   null       无访问
 *   '*'        全字段
 *   [..]       白名单
 *   {minus:[..]} 除指定字段外全可见
 */
function getVisibleFields(roles, objectType) {
  return getVisibleSpec(roles, objectType);
}

function pickByPath(doc, path) {
  const parts = path.split('.');
  let cur = doc;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}
function deleteByPath(doc, path) {
  const parts = path.split('.');
  let cur = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null) return;
    cur = cur[parts[i]];
  }
  if (cur && typeof cur === 'object') delete cur[parts[parts.length - 1]];
}

/** 按角色裁剪单个文档到可见字段；无访问返回 null。 */
function cropDoc(roles, objectType, doc) {
  if (doc == null) return doc;
  const spec = getVisibleFields(roles, objectType);
  if (spec === null) return null;
  if (spec === '*') return doc;
  if (Array.isArray(spec)) {
    const out = {};
    spec.forEach((k) => {
      const v = pickByPath(doc, k);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }
  if (spec && Array.isArray(spec.minus)) {
    // 素材位置类裁剪必须递归（贡献快照里的 content 可能嵌套在数组内）。
    if (spec.minus.every((k) => MATERIAL_LOCATION_FIELDS.indexOf(k) >= 0)) {
      return stripMaterialFields(doc);
    }
    const out = clone(doc);
    spec.minus.forEach((k) => deleteByPath(out, k));
    return out;
  }
  return null;
}

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

const MATERIAL_KEYS = ['location', 'rawUrl', 'storageUrl'];

function deepClone(x) {
  if (x instanceof Date) return new Date(x.getTime());
  if (Array.isArray(x)) return x.map(deepClone);
  if (x && typeof x === 'object') {
    const out = {};
    for (const k of Object.keys(x)) out[k] = deepClone(x[k]);
    return out;
  }
  return x;
}

function scrubMaterial(node, inContent) {
  if (Array.isArray(node)) {
    node.forEach((v) => scrubMaterial(v, inContent));
    return;
  }
  if (!node || typeof node !== 'object') return;
  Object.keys(node).forEach((k) => {
    if (inContent && MATERIAL_KEYS.indexOf(k) >= 0) {
      delete node[k];
      return;
    }
    scrubMaterial(node[k], inContent || k === 'content');
  });
}

/** 递归剥离任意层级的 content.location/rawUrl/storageUrl（含最终提交的贡献快照）。 */
function stripMaterialFields(value) {
  if (value == null || typeof value !== 'object') return value;
  const out = deepClone(value);
  scrubMaterial(out, false);
  return out;
}

module.exports = {
  OBJECTS,
  ACTION_ROLES,
  MATERIAL_LOCATION_FIELDS,
  hasRole,
  isAdmin,
  isImageDirector,
  isAdminDepartment,
  isImageStaff,
  canAccessAction,
  getVisibleFields,
  cropDoc,
  stripMaterialFields
};
