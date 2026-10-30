/**
 * R10/R11 回归测试：
 * - 退出申请与提交版本可通过授权列表发现，负责人可查看当前提交绑定的贡献快照；
 * - 重大变更复核后重算关闭；拒绝解除阻塞后自动关闭，需求变更使旧完成结果退回重审。
 */

const claimActions = require('../../cloudfunctions/claim/logic').actions;
const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const activityActions = require('../../cloudfunctions/activity/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(over = {}) {
  return new FakeStore(
    Object.assign(
      {
        members: [
          {
            _id: 'office',
            name: '行政',
            department: 'office',
            roles: [ROLES.ADMIN_DEPARTMENT],
            status: 'active'
          },
          {
            _id: 'director',
            name: '负责人',
            department: 'image',
            roles: [ROLES.IMAGE_DIRECTOR],
            status: 'active'
          },
          {
            _id: 'staff',
            name: '干事',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          }
        ],
        wechatBindings: [
          { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
        ],
        activities: [],
        tasks: [],
        taskParticipants: [],
        exitRequests: [],
        submissions: []
      },
      over
    )
  );
}

function doneActivity(over = {}) {
  return {
    _id: 'act1',
    type: 'original',
    reviewStatus: 'accepted',
    closeStatus: 'open',
    majorChangeStatus: 'none',
    firstPublishedAt: new Date(),
    requiredTaskIds: ['t1'],
    mediaRequirement: '照片',
    ...over
  };
}

function doneTask(over = {}) {
  return {
    _id: 't1',
    activityId: 'act1',
    name: '摄影',
    category: 'photo',
    deliverables: ['photo'],
    mode: 'assigned',
    quota: 1,
    publishStatus: 'published',
    status: 'done',
    required: true,
    deliverOwnerId: 'staff',
    currentFinalSubmissionId: 's1',
    firstPublishedAt: new Date(),
    activeParticipantMemberIds: ['staff'],
    allTimeParticipantMemberIds: ['staff'],
    ...over
  };
}

test('R11：拒绝重大变更解除阻塞后，满足条件应自动关闭活动', async () => {
  const store = seed({
    activities: [
      doneActivity({
        majorChangeStatus: 'major_change_pending',
        majorChangeRequest: {
          before: { mediaRequirement: '照片' },
          after: { mediaRequirement: '照片+视频' },
          reason: '外部新增需求'
        }
      })
    ],
    tasks: [doneTask()],
    taskParticipants: [{ _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active' }],
    submissions: [{ _id: 's1', taskId: 't1', submittedById: 'staff', status: 'done', version: 1 }]
  });

  await runAction(activityActions, store, 'director-openid', 'activity.reviewMajorChange', {
    activityId: 'act1',
    decision: 'rejected',
    reason: '维持原需求'
  });
  const activity = await store.get('activities', 'act1');
  expect(activity.majorChangeStatus).toBe('rejected');
  expect(activity.closeStatus).toBe('closed');
});

test('R11：通过需求类变更时旧完成结果退回重审，活动不得直接关闭', async () => {
  const store = seed({
    activities: [
      doneActivity({
        majorChangeStatus: 'major_change_pending',
        majorChangeRequest: {
          before: { mediaRequirement: '照片' },
          after: { mediaRequirement: '照片+视频' },
          reason: '外部新增需求'
        }
      })
    ],
    tasks: [doneTask()],
    taskParticipants: [{ _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active' }],
    submissions: [{ _id: 's1', taskId: 't1', submittedById: 'staff', status: 'done', version: 1 }]
  });

  await runAction(activityActions, store, 'director-openid', 'activity.reviewMajorChange', {
    activityId: 'act1',
    decision: 'approved',
    reason: '同意新增需求'
  });
  const activity = await store.get('activities', 'act1');
  expect(activity.mediaRequirement).toBe('照片+视频');
  expect(activity.closeStatus).toBe('open');
  const task = await store.get('tasks', 't1');
  expect(task.status).toBe('returned');
  expect(task.currentFinalSubmissionId).toBeNull();
  expect((await store.get('submissions', 's1')).status).toBe('returned');
});

test('R10：退出申请与提交版本可从列表发现，负责人可见贡献快照', async () => {
  const store = seed({
    activities: [doneActivity()],
    tasks: [doneTask({ status: 'pending_review' })],
    taskParticipants: [{ _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active' }],
    exitRequests: [
      { _id: 'e1', taskId: 't1', memberId: 'staff', status: 'pending', reason: '时间冲突' }
    ],
    submissions: [
      {
        _id: 's1',
        taskId: 't1',
        version: 1,
        submittedById: 'staff',
        status: 'pending_review',
        content: {
          contributions: [
            {
              submissionId: 'c1',
              contributorId: 'staff',
              content: { location: '保密位置', note: '成片' }
            }
          ]
        },
        createdAt: new Date()
      }
    ]
  });

  const exits = await runAction(claimActions, store, 'director-openid', 'claim.listExitRequests', {
    filter: { status: 'pending' }
  });
  expect(exits.exitRequests.length).toBe(1);
  expect(exits.exitRequests[0].taskName).toBe('摄影');

  const asDirector = await runAction(
    deliveryActions,
    store,
    'director-openid',
    'delivery.listSubmissions',
    {
      filter: { taskId: 't1' }
    }
  );
  expect(asDirector.submissions.length).toBe(1);
  expect(asDirector.submissions[0].content.contributions[0].content.location).toBe('保密位置');

  const asOffice = await runAction(
    deliveryActions,
    store,
    'office-openid',
    'delivery.listSubmissions',
    {
      filter: { taskId: 't1' }
    }
  );
  expect(asOffice.submissions[0].content.contributions[0].content.location).toBeUndefined();

  await expect(
    runAction(deliveryActions, store, 'staff-openid', 'delivery.listSubmissions', {})
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});
