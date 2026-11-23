const { seed, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');

const actionGroups = Object.assign({}, groups, {
  delivery: require('../../cloudfunctions/delivery/logic').actions,
  stat: require('../../cloudfunctions/stat/logic').actions
});

const callGroup = (store, actor, group, action, payload = {}) =>
  runAction(actionGroups[group], store, 'wx-' + actor, action, payload);

describe('009 云函数信息闭环与权限边界契约', () => {
  test('activity.list 附带最新 latestDecision，且拒绝无权管理员访问', async () => {
    const store = seed({
      activityDecisions: [
        {
          _id: 'd1',
          activityId: 'act',
          kind: 'review',
          decision: 'need_more',
          reason: '请补充场地信息',
          decidedAt: new Date('2026-11-01T10:00:00Z')
        },
        {
          _id: 'd2',
          activityId: 'act',
          kind: 'review',
          decision: 'reject',
          reason: '当天档期冲突',
          decidedAt: new Date('2026-11-02T10:00:00Z')
        }
      ]
    });

    const officeRes = await callGroup(store, 'office', 'activity', 'activity.list');
    expect(officeRes.activities[0].latestDecision).toMatchObject({
      kind: 'review',
      decision: 'reject',
      reason: '当天档期冲突'
    });

    const dirRes = await callGroup(store, 'director', 'activity', 'activity.list');
    expect(dirRes.activities[0].latestDecision).toMatchObject({
      decision: 'reject',
      reason: '当天档期冲突'
    });

    await expect(callGroup(store, 'owner', 'activity', 'activity.list')).rejects.toMatchObject({
      code: 'AUTH_DENIED'
    });
  });

  test('task.list 附带活动时间地点、去重贡献人数及合规退回意见（不泄漏 basis）', async () => {
    const store = seed({
      activities: [
        {
          _id: 'act',
          name: '中心活动',
          time: '2026-11-12 14:30',
          place: '主楼报告厅',
          type: 'original',
          reviewStatus: 'accepted',
          closeStatus: 'open',
          majorChangeStatus: 'none',
          createdBy: 'office'
        }
      ],
      tasks: [
        {
          _id: 'open',
          activityId: 'act',
          name: '摄影任务',
          category: 'photo',
          deliverables: ['photo'],
          mode: 'open_claim',
          quota: 2,
          status: 'returned',
          publishStatus: 'published',
          deliverOwnerId: 'staff',
          activeParticipantMemberIds: ['staff'],
          allTimeParticipantMemberIds: ['staff']
        },
        {
          _id: 'assigned',
          activityId: 'act',
          name: '剪辑任务',
          category: 'editing',
          deliverables: ['edited_video'],
          mode: 'assigned',
          quota: 1,
          status: 'returned',
          publishStatus: 'published',
          deliverOwnerId: 'staff2',
          activeParticipantMemberIds: ['staff2'],
          allTimeParticipantMemberIds: ['staff2']
        }
      ],
      taskParticipants: [
        { _id: 'open:staff', taskId: 'open', memberId: 'staff', state: 'active' },
        { _id: 'assigned:staff2', taskId: 'assigned', memberId: 'staff2', state: 'active' }
      ],
      submissions: [
        {
          _id: 's1',
          taskId: 'open',
          version: 1,
          contributorId: 'staff',
          submittedById: null,
          status: 'pending_review',
          content: { note: 'v1' }
        },
        {
          _id: 's2',
          taskId: 'open',
          version: 2,
          contributorId: 'staff',
          submittedById: null,
          status: 'pending_review',
          content: { note: 'v2' }
        },
        {
          _id: 's3',
          taskId: 'open',
          version: 3,
          contributorId: 'staff2',
          submittedById: null,
          status: 'historical',
          content: { note: 'hist' }
        },
        {
          _id: 's4',
          taskId: 'open',
          version: 4,
          contributorId: null,
          submittedById: 'staff',
          status: 'returned',
          reviewReason: '画面偏暗请重新调色'
        },
        {
          _id: 's5',
          taskId: 'assigned',
          version: 1,
          contributorId: null,
          submittedById: 'staff2',
          status: 'returned',
          reviewReason: null
        }
      ],
      teacherReviews: [
        { _id: 'tr1', submissionId: 's5', conclusion: 'failed', basis: '老师内部保密评语' }
      ]
    });

    const staffRes = await callGroup(store, 'staff', 'task', 'task.list');
    const openTask = staffRes.tasks.find((t) => t._id === 'open');
    expect(openTask).toMatchObject({
      activityTime: '2026-11-12 14:30',
      activityPlace: '主楼报告厅',
      contributionCount: 1,
      latestReturnReason: '画面偏暗请重新调色'
    });

    const dirRes = await callGroup(store, 'director', 'task', 'task.list');
    const assignedTask = dirRes.tasks.find((t) => t._id === 'assigned');
    expect(assignedTask.latestReturnReason).toBe('老师终审未通过，请结合负责人意见修改后重新提交');
    expect(assignedTask.latestReturnReason).not.toContain('老师内部保密评语');
  });

  test('delivery 通知包含 taskName 与退回 reason，且老师终审通知绝不写入 basis', async () => {
    const store = seed({
      tasks: [
        {
          _id: 'open',
          activityId: 'act',
          name: '摄影任务',
          category: 'photo',
          deliverables: ['photo'],
          mode: 'open_claim',
          quota: 2,
          status: 'executing',
          publishStatus: 'published',
          deliverOwnerId: 'staff',
          activeParticipantMemberIds: ['staff'],
          allTimeParticipantMemberIds: ['staff']
        },
        {
          _id: 'editTask',
          activityId: 'act',
          name: '剪辑任务',
          category: 'editing',
          deliverables: ['edited_video'],
          mode: 'assigned',
          quota: 1,
          status: 'teacher_review_pending',
          publishStatus: 'published',
          deliverOwnerId: 'staff2',
          currentFinalSubmissionId: 'editTask:1',
          finalSubmissionIds: ['editTask:1'],
          activeParticipantMemberIds: ['staff2'],
          allTimeParticipantMemberIds: ['staff2']
        }
      ],
      taskParticipants: [
        { _id: 'open:staff', taskId: 'open', memberId: 'staff', state: 'active' },
        { _id: 'editTask:staff2', taskId: 'editTask', memberId: 'staff2', state: 'active' }
      ],
      submissions: [
        {
          _id: 'editTask:1',
          taskId: 'editTask',
          version: 1,
          contributorId: null,
          submittedById: 'staff2',
          status: 'teacher_review_pending',
          content: { contributions: [] }
        }
      ]
    });

    await callGroup(store, 'staff', 'delivery', 'delivery.reportProgress', {
      taskId: 'open',
      anomaly: '云台故障'
    });
    const anomalyNotices = await store.find('notifications', { type: 'progress_anomaly' });
    expect(anomalyNotices[0].summary).toMatchObject({
      taskId: 'open',
      taskName: '摄影任务',
      anomaly: '云台故障'
    });

    const sub = await callGroup(store, 'staff', 'delivery', 'delivery.finalSubmit', {
      taskId: 'open'
    });
    await callGroup(store, 'director', 'delivery', 'delivery.reviewDeliverable', {
      submissionId: sub.submissionId,
      result: 'reject',
      reason: '主体略虚焦'
    });
    const reviewNotices = await store.find('notifications', { type: 'deliverable_reviewed' });
    expect(reviewNotices[0].summary).toMatchObject({
      taskId: 'open',
      taskName: '摄影任务',
      result: 'reject',
      reason: '主体略虚焦'
    });

    await callGroup(store, 'director', 'delivery', 'delivery.registerTeacherReview', {
      submissionId: 'editTask:1',
      teacherName: '张老师',
      actualReviewAt: '2026-11-10',
      conclusion: 'failed',
      basis: '老师指出片头节奏太慢'
    });
    const teacherNotices = await store.find('notifications', { type: 'teacher_reviewed' });
    expect(teacherNotices[0].summary).toEqual({
      taskId: 'editTask',
      taskName: '剪辑任务',
      conclusion: 'failed'
    });
    expect(teacherNotices[0].summary).not.toHaveProperty('basis');
  });

  test('guidance.taskGuidance 按角色隔离交付截止时间与老师终审 basis', async () => {
    const store = seed({
      activities: [
        {
          _id: 'act',
          name: '中心活动',
          time: '2026-11-12 14:30',
          place: '主楼报告厅',
          shootingFocus: '大合影与主讲特写',
          mediaRequirement: '现场照片、剪辑成片',
          deliverDeadline: '2026-11-15',
          type: 'original',
          reviewStatus: 'accepted',
          closeStatus: 'open',
          majorChangeStatus: 'none',
          createdBy: 'office'
        }
      ],
      tasks: [
        {
          _id: 'tRet',
          activityId: 'act',
          name: '返修摄影',
          category: 'photo',
          deliverables: ['photo'],
          mode: 'open_claim',
          quota: 2,
          status: 'returned',
          publishStatus: 'published',
          deliverOwnerId: 'staff',
          activeParticipantMemberIds: ['staff'],
          allTimeParticipantMemberIds: ['staff']
        }
      ],
      taskParticipants: [
        {
          _id: 'tRet:staff',
          taskId: 'tRet',
          memberId: 'staff',
          state: 'active',
          isDeliverOwner: true
        }
      ],
      submissions: [
        {
          _id: 'sub-ret',
          taskId: 'tRet',
          version: 2,
          contributorId: null,
          submittedById: 'staff',
          status: 'returned',
          reviewReason: null
        }
      ],
      teacherReviews: [
        {
          _id: 'tr-ret',
          submissionId: 'sub-ret',
          conclusion: 'failed',
          basis: '敏感内部依据：色温偏差'
        }
      ]
    });

    const staffView = await callGroup(store, 'staff', 'guidance', 'guidance.taskGuidance', {
      taskId: 'tRet'
    });
    expect(staffView).toMatchObject({
      activityShootingFocus: '大合影与主讲特写',
      activityMediaRequirement: '现场照片、剪辑成片',
      activityDeliverDeadline: '',
      activityCloseStatus: 'open',
      viewer: {
        isParticipant: true,
        isDeliverOwner: true,
        canExecute: true,
        canFinalSubmit: true
      }
    });
    expect(staffView.latestReturnReason).not.toContain('敏感内部依据');

    const officeView = await callGroup(store, 'office', 'guidance', 'guidance.taskGuidance', {
      taskId: 'tRet'
    });
    expect(officeView.activityDeliverDeadline).toBe('2026-11-15');
    expect(officeView.latestReturnReason).not.toContain('敏感内部依据');

    const dirView = await callGroup(store, 'director', 'guidance', 'guidance.taskGuidance', {
      taskId: 'tRet'
    });
    expect(dirView.activityDeliverDeadline).toBe('2026-11-15');
    expect(dirView.latestReturnReason).toBe('敏感内部依据：色温偏差');
  });

  test('stat.query 返回环比与 6 个月趋势，且干事个人档案严格按本人隔离', async () => {
    const store = seed({
      activities: [
        {
          _id: 'a1',
          name: '十月活动',
          time: '2026-10-15 14:00',
          type: 'original',
          reviewStatus: 'accepted',
          closeStatus: 'closed',
          createdAt: new Date('2026-10-10T04:00:00Z')
        },
        {
          _id: 'a2',
          name: '十一月活动',
          time: '2026-11-15 14:00',
          type: 'original',
          reviewStatus: 'accepted',
          closeStatus: 'open',
          createdAt: new Date('2026-11-05T04:00:00Z')
        }
      ],
      tasks: [
        {
          _id: 'tOct',
          activityId: 'a1',
          name: '十月摄影',
          category: 'photo',
          deliverables: ['photo'],
          mode: 'open_claim',
          quota: 1,
          status: 'done',
          publishStatus: 'published',
          deliverOwnerId: 'staff',
          firstPublishedAt: new Date('2026-10-12T04:00:00Z')
        },
        {
          _id: 'tNov1',
          activityId: 'a2',
          name: '十一月摄像',
          category: 'video',
          deliverables: ['raw_video'],
          mode: 'open_claim',
          quota: 2,
          status: 'executing',
          publishStatus: 'published',
          deliverOwnerId: 'staff2',
          firstPublishedAt: new Date('2026-11-06T04:00:00Z')
        },
        {
          _id: 'tNovOther',
          activityId: 'a2',
          name: '他人剪辑任务',
          category: 'editing',
          deliverables: ['edited_video'],
          mode: 'assigned',
          quota: 1,
          status: 'done',
          publishStatus: 'published',
          deliverOwnerId: 'staff2',
          firstPublishedAt: new Date('2026-11-07T04:00:00Z')
        }
      ],
      taskParticipants: [
        {
          _id: 'tOct:staff',
          taskId: 'tOct',
          memberId: 'staff',
          state: 'active',
          isDeliverOwner: true
        },
        {
          _id: 'tNov1:staff',
          taskId: 'tNov1',
          memberId: 'staff',
          state: 'active',
          isDeliverOwner: false
        },
        {
          _id: 'tNovOther:staff2',
          taskId: 'tNovOther',
          memberId: 'staff2',
          state: 'active',
          isDeliverOwner: true
        }
      ]
    });

    const staffStat = await callGroup(store, 'staff', 'stat', 'stat.query', { month: '2026-11' });
    expect(staffStat.activities).toBeNull();
    expect(staffStat.tasks).toBeNull();
    expect(staffStat.completionRate).toBeNull();
    expect(staffStat.prevMonth).toBeUndefined();
    expect(staffStat.trend).toBeUndefined();
    expect(staffStat.participation).toEqual({ pairs: 1, members: 1 });
    expect(staffStat.personalArchive).toMatchObject({
      monthPairs: 1,
      totalTasks: 2,
      completedTasks: 1,
      deliverOwnerCount: 1,
      categories: { photo: 1, video: 1, editing: 0, composite: 0 }
    });
    expect(staffStat.personalArchive.recentTasks.map((t) => t.taskId)).toEqual(['tNov1', 'tOct']);
    expect(staffStat.personalArchive.badges.map((b) => b.id)).toEqual(
      expect.arrayContaining(['first_shot', 'lead_owner'])
    );

    const dirStat = await callGroup(store, 'director', 'stat', 'stat.query', { month: '2026-11' });
    expect(dirStat.activities.total).toBe(1);
    expect(dirStat.tasks.total).toBe(2);
    expect(dirStat.completionRate).toEqual({ denominator: 2, completed: 1, rate: 50 });
    expect(dirStat.prevMonth).toEqual({
      month: '2026-10',
      activitiesTotal: 1,
      tasksTotal: 1,
      rate: 100,
      rateDelta: -50
    });
    expect(dirStat.trend.map((x) => x.month)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11'
    ]);
    expect(dirStat.personalArchive).toBeNull();
  });
});
