/**
 * CR-001 US4 回归测试：指导与自查不改变 V1 认领、审核、关闭与统计（CR001-FR-021—024）。
 */

const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const claimActions = require('../../cloudfunctions/claim/logic').actions;
const guidanceActions = require('../../cloudfunctions/guidance/logic').actions;
const statActions = require('../../cloudfunctions/stat/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(over = {}) {
  return new FakeStore(
    Object.assign(
      {
        members: [
          {
            _id: 'director',
            name: '负责人',
            department: 'image',
            roles: [ROLES.IMAGE_DIRECTOR],
            status: 'active'
          },
          {
            _id: 'admin',
            name: '行政',
            department: 'office',
            roles: [ROLES.ADMIN_DEPARTMENT],
            status: 'active'
          },
          {
            _id: 'staff',
            name: '甲',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          },
          {
            _id: 'staff2',
            name: '乙',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          }
        ],
        wechatBindings: [
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-admin', memberId: 'admin', openid: 'admin-openid', status: 'active' },
          { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' },
          { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' }
        ],
        activities: [
          {
            _id: 'act1',
            type: 'original',
            reviewStatus: 'accepted',
            closeStatus: 'open',
            majorChangeStatus: 'none',
            guidanceTypeId: 'type1',
            firstPublishedAt: new Date(),
            requiredTaskIds: ['task1', 'task2']
          }
        ],
        tasks: [
          {
            _id: 'task1',
            activityId: 'act1',
            name: '摄影',
            category: 'photo',
            deliverables: ['photo'],
            mode: 'assigned',
            quota: 1,
            required: true,
            status: 'executing',
            publishStatus: 'published',
            deliverOwnerId: 'staff',
            firstPublishedAt: new Date()
          },
          {
            _id: 'task2',
            activityId: 'act1',
            name: '开放认领',
            category: 'photo',
            deliverables: ['photo'],
            mode: 'open_claim',
            quota: 1,
            required: false,
            status: 'pending_arrange',
            publishStatus: 'published',
            firstPublishedAt: new Date(),
            activeParticipantMemberIds: []
          }
        ],
        taskParticipants: [{ _id: 'p1', taskId: 'task1', memberId: 'staff', state: 'active' }],
        taskGuidanceSnapshots: [
          {
            _id: 'task1',
            taskId: 'task1',
            activityId: 'act1',
            applicable: true,
            matched: true,
            typeId: 'type1',
            typeName: '迎新晚会',
            templateId: 'tpl1',
            templateName: '迎新拍摄 V1',
            templateVersion: 1,
            frames: [],
            checklistItems: [{ itemId: 'c1', text: '检查白平衡' }],
            publishedAt: new Date(),
            generatedBy: 'director',
            publishAction: 'publish_first_full_set'
          }
        ],
        taskCheckStates: [],
        submissions: []
      },
      over
    )
  );
}

test('指导未勾选不阻止最终提交、审核与自动关闭', async () => {
  const store = seed();
  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 'task1'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: sub.submissionId,
    result: 'approve'
  });

  expect((await store.get('tasks', 'task1')).status).toBe('done');
  // task2 非必要任务（required:false），不阻止关闭。
  expect((await store.get('activities', 'act1')).closeStatus).toBe('closed');
});

test('勾选自查不改变认领名额与审核结论', async () => {
  const store = seed();
  await runAction(guidanceActions, store, 'staff-openid', 'guidance.setCheck', {
    taskId: 'task1',
    itemId: 'c1',
    checked: true
  });
  const claimed = await runAction(claimActions, store, 'staff2-openid', 'claim.claimTask', {
    taskId: 'task2'
  });
  expect(claimed.participantId).toBeTruthy();
  const task = await store.get('tasks', 'task2');
  expect(task.activeParticipantMemberIds).toEqual(['staff2']);
  expect((await store.get('taskParticipants', claimed.participantId)).state).toBe('active');
});

test('指导与自查不增加统计任务数、参与次数或完成率分母', async () => {
  const store = seed();
  const sub = await runAction(deliveryActions, store, 'staff-openid', 'delivery.finalSubmit', {
    taskId: 'task1'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: sub.submissionId,
    result: 'approve'
  });

  const stat = await runAction(statActions, store, 'admin-openid', 'stat.query', {});
  expect(stat.activities.total).toBe(1);
  expect(stat.tasks.total).toBe(1);
  expect(stat.completionRate).toEqual({ denominator: 1, completed: 1, rate: 100 });
  expect(stat.participation).toEqual({ pairs: 1, members: 1 });
});
