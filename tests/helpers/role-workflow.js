const { FakeStore } = require('./fake-store');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { ROLES } = require('../../cloudfunctions/_shared/constants');
const groups = Object.fromEntries(
  ['auth', 'member', 'activity', 'task', 'claim', 'guidance', 'notify', 'supplement'].map(
    (name) => [name, require('../../cloudfunctions/' + name + '/logic').actions]
  )
);

function seed(extra = {}) {
  const roles = {
    owner: [ROLES.ADMIN],
    otherAdmin: [ROLES.ADMIN],
    office: [ROLES.ADMIN_DEPARTMENT],
    director: [ROLES.IMAGE_DIRECTOR],
    staff: [ROLES.IMAGE_STAFF],
    staff2: [ROLES.IMAGE_STAFF],
    target: [ROLES.IMAGE_STAFF],
    target2: [ROLES.IMAGE_STAFF]
  };
  const baseTask = {
    activityId: 'act',
    name: '摄影任务',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'open_claim',
    quota: 2,
    status: 'pending_arrange',
    publishStatus: 'published',
    activeParticipantMemberIds: [],
    allTimeParticipantMemberIds: []
  };
  return new FakeStore({
    members: Object.entries(roles).map(([id, assigned]) => ({
      _id: id,
      name: id,
      department: ['owner', 'otherAdmin', 'office'].includes(id) ? 'office' : 'image',
      roles: assigned,
      status: 'active'
    })),
    wechatBindings: Object.keys(roles)
      .filter((id) => !id.startsWith('target'))
      .map((id) => ({ _id: 'b-' + id, openid: 'wx-' + id, memberId: id, status: 'active' })),
    configs: [
      { _id: 'firstAdminInitialized', key: 'firstAdminInitialized', value: { memberId: 'owner' } }
    ],
    activities: [
      {
        _id: 'act',
        name: '中心活动',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        createdBy: 'office'
      }
    ],
    tasks: [
      { ...baseTask, _id: 'open' },
      { ...baseTask, _id: 'assigned', mode: 'assigned' }
    ],
    guidanceTypes: [{ _id: 'type', name: '报告厅', status: 'active' }],
    guidanceTemplates: [
      {
        _id: 'template',
        typeId: 'type',
        name: '报告厅拍摄',
        version: 1,
        status: 'enabled',
        frames: []
      }
    ],
    guidanceEnabled: [{ _id: 'type', templateId: 'template' }],
    bindCodes: [
      {
        _id: 'code',
        code: 'TARGET88',
        openid: 'wx-target',
        expiresAt: new Date(Date.now() + 3600000)
      }
    ],
    taskParticipants: [],
    exitRequests: [],
    notifications: [],
    auditLogs: [],
    ...extra
  });
}
const call = (store, actor, action, payload = {}) =>
  runAction(groups[action.split('.')[0]], store, 'wx-' + actor, action, payload);
const fields = {
  name: '活动',
  form: '现场',
  time: '2026-11-08',
  place: '活动中心',
  host: '主办部门',
  mediaRequirement: '摄影'
};
const invitation = (targetMemberId = 'target') => ({
  targetMemberId,
  applicantCode: 'TARGET88',
  expiresAt: new Date(Date.now() + 3600000),
  verifiedAssertion: { verifiedBy: 'owner' }
});

module.exports = { seed, call, fields, invitation, groups };
