/**
 * 全局业务常量（角色、部门、集合、状态枚举）。
 * 本文件是权限矩阵与各云函数共享的唯一枚举来源（宪章 III / VI）。
 */

const ROLES = {
  ADMIN: 'admin', // 系统管理员（ROLE-04）
  ADMIN_DEPARTMENT: 'admin_department', // 行政部成员（ROLE-01）
  IMAGE_DIRECTOR: 'image_director', // 影像部负责人（ROLE-02）
  IMAGE_STAFF: 'image_staff' // 影像部干事（ROLE-03）
};

const ROLES_LIST = Object.values(ROLES);

const DEPARTMENTS = {
  OFFICE: 'office', // 行政部
  IMAGE: 'image' // 影像部
};

const DEPARTMENTS_LIST = Object.values(DEPARTMENTS);

const COLLECTIONS = [
  'guidanceTypes',
  'guidanceTemplates',
  'guidanceEnabled',
  'taskGuidanceSnapshots',
  'taskCheckStates',
  'members',
  'joinApplications',
  'bindCodes',
  'invitations',
  'wechatBindings',
  'activities',
  'activityDecisions',
  'tasks',
  'taskParticipants',
  'exitRequests',
  'submissions',
  'teacherReviews',
  'auditLogs',
  'notifications',
  'configs'
];

// 成员状态
const MEMBER_STATUS = { ACTIVE: 'active', DISABLED: 'disabled' };

// 凭证状态
const INVITATION_STATUS = {
  UNUSED: 'unused',
  USED: 'used',
  REVOKED: 'revoked',
  EXPIRED: 'expired'
};

// 微信绑定状态
const BINDING_STATUS = { ACTIVE: 'active', REVOKED: 'revoked' };

// 活动类型
const ACTIVITY_TYPE = { ORIGINAL: 'original', SUPPLEMENT: 'supplement' };

// 活动审核状态（reviewStatus）
const ACTIVITY_REVIEW = {
  DRAFT: 'draft',
  PENDING_REVIEW: 'pending_review',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  NEED_MORE: 'need_more'
};

// 重大变更复核状态（majorChangeStatus）
const MAJOR_CHANGE = {
  NONE: 'none',
  PENDING: 'major_change_pending',
  APPROVED: 'approved',
  REJECTED: 'rejected'
};

// 活动关闭状态
const ACTIVITY_CLOSE = { OPEN: 'open', CLOSED: 'closed', CANCELLED: 'cancelled' };

// 活动审核决定
const ACTIVITY_DECISION = { ACCEPT: 'accept', REJECT: 'reject', NEED_MORE: 'need_more' };
const MAJOR_CHANGE_DECISION = { APPROVED: 'approved', REJECTED: 'rejected' };

// 任务类别
const TASK_CATEGORY = {
  PHOTO: 'photo',
  VIDEO: 'video',
  EDITING: 'editing',
  COMPOSITE: 'composite' // 整体小组
};

// 交付物种类
const DELIVERABLES = { PHOTO: 'photo', RAW_VIDEO: 'raw_video', EDITED_VIDEO: 'edited_video' };

// 任务分派模式
const TASK_MODE = { ASSIGNED: 'assigned', OPEN_CLAIM: 'open_claim' };

// 任务发布状态
const TASK_PUBLISH = { DRAFT: 'draft', PUBLISHED: 'published', REMOVED: 'removed_from_scope' };

// 任务执行状态
const TASK_EXEC = {
  PENDING_ARRANGE: 'pending_arrange',
  PENDING_EXEC: 'pending_exec',
  EXECUTING: 'executing',
  PENDING_REVIEW: 'pending_review',
  DIRECTOR_REVIEW: 'director_review',
  TEACHER_REVIEW_PENDING: 'teacher_review_pending',
  DONE: 'done',
  RETURNED: 'returned'
};

// 参与记录状态
const PARTICIPANT_STATE = {
  ACTIVE: 'active',
  EXITED_APPROVED: 'exited_approved',
  REMOVED: 'removed',
  ENDED_BY_CANCEL: 'ended_by_cancel'
};

// 退出申请状态
const EXIT_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  ENDED_BY_ADJUST: 'ended_by_adjust',
  ENDED_BY_CANCEL: 'ended_by_cancel'
};

// 提交版本状态
const SUBMISSION_STATUS = {
  PENDING_REVIEW: 'pending_review',
  DIRECTOR_REVIEW: 'director_review',
  TEACHER_REVIEW_PENDING: 'teacher_review_pending',
  DONE: 'done',
  RETURNED: 'returned',
  SUPERSEDED: 'superseded', // 被更新的最终提交取代（R07：旧版本不可再审核或完成）
  HISTORICAL: 'historical' // 取消/关闭后登记的历史贡献事实（R12：只追加、不恢复执行）
};

// 老师终审结论
const TEACHER_CONCLUSION = { PASSED: 'passed', FAILED: 'failed' };

// CR-001 指导类型 / 模板 / 匹配原因（002-shooting-guidance-mvp）
const GUIDANCE_TYPE_STATUS = { ACTIVE: 'active', DISABLED: 'disabled' };

const GUIDANCE_TEMPLATE_STATUS = { DRAFT: 'draft', ENABLED: 'enabled', DISABLED: 'disabled' };

const GUIDANCE_MATCH_REASON = {
  NO_TYPE: 'no_type',
  NO_ENABLED_TEMPLATE: 'no_enabled_template',
  TYPE_DISABLED: 'type_disabled'
};

module.exports = {
  ROLES,
  ROLES_LIST,
  DEPARTMENTS,
  DEPARTMENTS_LIST,
  COLLECTIONS,
  MEMBER_STATUS,
  INVITATION_STATUS,
  BINDING_STATUS,
  ACTIVITY_TYPE,
  ACTIVITY_REVIEW,
  MAJOR_CHANGE,
  ACTIVITY_CLOSE,
  ACTIVITY_DECISION,
  MAJOR_CHANGE_DECISION,
  TASK_CATEGORY,
  DELIVERABLES,
  TASK_MODE,
  TASK_PUBLISH,
  TASK_EXEC,
  PARTICIPANT_STATE,
  EXIT_STATUS,
  SUBMISSION_STATUS,
  TEACHER_CONCLUSION,
  GUIDANCE_TYPE_STATUS,
  GUIDANCE_TEMPLATE_STATUS,
  GUIDANCE_MATCH_REASON
};
