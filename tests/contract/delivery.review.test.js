/**
 * T041 契约测试：分级审核链（普通素材负责人确认 / 成片初审 + 老师终审）、自审拒绝、修改重审。
 * 关联：DEL-003~006、CL-013/014、SC-006。
 */

const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seedDelivery(extra = {}) {
  const members = [
    {
      _id: 'director',
      name: '负责人',
      department: 'image',
      roles: [ROLES.IMAGE_DIRECTOR],
      status: 'active'
    },
    {
      _id: 'staff1',
      name: '干事1',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    },
    {
      _id: 'staff2',
      name: '干事2',
      department: 'image',
      roles: [ROLES.IMAGE_STAFF],
      status: 'active'
    }
  ];
  const wechatBindings = [
    { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
    { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' },
    { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' }
  ];
  const activities = [
    { _id: 'act1', reviewStatus: 'accepted', majorChangeStatus: 'none', closeStatus: 'open' }
  ];
  const tasks = [
    {
      _id: 't_photo',
      activityId: 'act1',
      name: '普通摄影',
      category: 'photo',
      deliverables: ['photo'],
      mode: 'assigned',
      quota: 2,
      required: true,
      status: 'pending_arrange',
      publishStatus: 'published',
      deliverOwnerId: 'staff1'
    },
    {
      _id: 't_video',
      activityId: 'act1',
      name: '成片剪辑',
      category: 'editing',
      deliverables: ['edited_video'],
      mode: 'assigned',
      quota: 2,
      required: true,
      status: 'pending_arrange',
      publishStatus: 'published',
      deliverOwnerId: 'staff1'
    }
  ];
  const taskParticipants = [
    {
      _id: 'tp1',
      taskId: 't_photo',
      memberId: 'staff1',
      state: 'active',
      isDeliverOwner: true,
      roleAtJoin: { department: 'image', roles: [ROLES.IMAGE_STAFF] }
    },
    {
      _id: 'tp2',
      taskId: 't_video',
      memberId: 'staff1',
      state: 'active',
      isDeliverOwner: true,
      roleAtJoin: { department: 'image', roles: [ROLES.IMAGE_STAFF] }
    }
  ];
  const base = {
    members,
    wechatBindings,
    activities,
    tasks,
    taskParticipants,
    submissions: [],
    teacherReviews: [],
    notifications: [],
    auditLogs: []
  };
  return new FakeStore(Object.assign({}, base, extra || {}));
}

test('普通素材最终提交后任务不自动完成（提交本身不完成，DEL-003）', async () => {
  const store = seedDelivery();
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_photo' }
  );
  const t = await store.get('tasks', 't_photo');
  expect(t.status).toBe('pending_review');
  const s = await store.get('submissions', submissionId);
  expect(s.status).toBe('pending_review');
});

test('普通素材经未参与负责人确认后任务完成', async () => {
  const store = seedDelivery();
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_photo' }
  );
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId,
    result: 'approve'
  });
  const t = await store.get('tasks', 't_photo');
  expect(t.status).toBe('done');
  const s = await store.get('submissions', submissionId);
  expect(s.status).toBe('done');
});

test('成片仅初审通过不得完成，转待老师终审（DEL-004）', async () => {
  const store = seedDelivery();
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_video' }
  );
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId,
    result: 'approve'
  });
  const t = await store.get('tasks', 't_video');
  expect(t.status).toBe('teacher_review_pending');
  expect(t.status).not.toBe('done');
  const s = await store.get('submissions', submissionId);
  expect(s.status).toBe('teacher_review_pending');
});

test('成片老师终审通过后任务完成', async () => {
  const store = seedDelivery();
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_video' }
  );
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId,
    result: 'approve'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.registerTeacherReview', {
    submissionId,
    teacherName: '王老师',
    actualReviewAt: '2026-11-02',
    conclusion: 'passed',
    basis: '成片画面与剪辑合格'
  });
  const t = await store.get('tasks', 't_video');
  expect(t.status).toBe('done');
  const reviews = await store.find('teacherReviews', { submissionId });
  expect(reviews.length).toBe(1);
  expect(reviews[0].recordedBy).toBe('director');
});

test('终审缺必填不得完成（DEL_MISSING_FIELD）', async () => {
  const store = seedDelivery();
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_video' }
  );
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId,
    result: 'approve'
  });
  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.registerTeacherReview', {
      submissionId,
      teacherName: '王老师',
      actualReviewAt: '2026-11-02',
      conclusion: 'passed'
    })
  ).rejects.toMatchObject({ code: 'DEL_MISSING_FIELD' });
  const t = await store.get('tasks', 't_video');
  expect(t.status).toBe('teacher_review_pending');
});

test('曾参与任务的负责人不得自审（DEL_SELF_REVIEW）', async () => {
  const store = seedDelivery();
  await store.insert('taskParticipants', {
    _id: 'tp3',
    taskId: 't_photo',
    memberId: 'director',
    state: 'removed',
    isDeliverOwner: false,
    roleAtJoin: { department: 'image', roles: [ROLES.IMAGE_DIRECTOR] }
  });
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_photo' }
  );
  await expect(
    runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
      submissionId,
      result: 'approve'
    })
  ).rejects.toMatchObject({ code: 'DEL_SELF_REVIEW' });
  const t = await store.get('tasks', 't_photo');
  expect(t.status).toBe('pending_review');
});

test('审核退回后重新提交形成新版本并重走审核链（DEL-006）', async () => {
  const store = seedDelivery();
  const first = await runAction(deliveryActions, store, 'staff1-openid', 'delivery.finalSubmit', {
    taskId: 't_photo'
  });
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: first.submissionId,
    result: 'reject',
    reason: '素材不合格，需重拍'
  });
  let t = await store.get('tasks', 't_photo');
  expect(t.status).toBe('returned');
  expect((await store.get('submissions', first.submissionId)).status).toBe('returned');

  const second = await runAction(deliveryActions, store, 'staff1-openid', 'delivery.finalSubmit', {
    taskId: 't_photo'
  });
  expect(second.version).toBeGreaterThan(first.version);
  const secondDoc = await store.get('submissions', second.submissionId);
  expect(secondDoc.parentVersionId).toBe(first.submissionId);

  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId: second.submissionId,
    result: 'approve'
  });
  t = await store.get('tasks', 't_photo');
  expect(t.status).toBe('done');
  // 旧版本保留、新版本完成
  expect((await store.get('submissions', first.submissionId)).status).toBe('returned');
  expect((await store.get('submissions', second.submissionId)).status).toBe('done');
});

test('交付审核完成最后一个必要任务后自动关闭活动（T048、CLOSE-001）', async () => {
  const store = seedDelivery();
  // 仅 t_photo 为有效必要任务；活动已完成首次完整发布。
  await store.update('tasks', 't_video', { publishStatus: 'removed_from_scope' });
  await store.update('activities', 'act1', { firstPublishedAt: new Date('2026-10-01') });

  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_photo' }
  );
  await runAction(deliveryActions, store, 'director-openid', 'delivery.reviewDeliverable', {
    submissionId,
    result: 'approve'
  });

  const a = await store.get('activities', 'act1');
  expect(a.closeStatus).toBe('closed');
});

test('delivery.listSubmissions 附带姓名与成片标记，并保持行政对素材位置的隔离', async () => {
  const store = seedDelivery({
    members: [
      {
        _id: 'director',
        name: '负责人',
        department: 'image',
        roles: [ROLES.IMAGE_DIRECTOR],
        status: 'active'
      },
      {
        _id: 'office',
        name: '行政老师',
        department: 'office',
        roles: [ROLES.ADMIN_DEPARTMENT],
        status: 'active'
      },
      {
        _id: 'staff1',
        name: '干事1',
        department: 'image',
        roles: [ROLES.IMAGE_STAFF],
        status: 'active'
      }
    ],
    wechatBindings: [
      { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
      { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
      { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' }
    ]
  });
  await runAction(deliveryActions, store, 'staff1-openid', 'delivery.submitContribution', {
    taskId: 't_video',
    content: { note: '已剪辑完成', location: 'NAS://video/final.mp4' }
  });
  const { submissionId } = await runAction(
    deliveryActions,
    store,
    'staff1-openid',
    'delivery.finalSubmit',
    { taskId: 't_video' }
  );

  const byDirector = await runAction(
    deliveryActions,
    store,
    'director-openid',
    'delivery.listSubmissions',
    {}
  );
  const finalSub = byDirector.submissions.find((s) => s._id === submissionId);
  expect(finalSub.submittedByName).toBe('干事1');
  expect(finalSub.needsTeacherReview).toBe(true);
  expect(finalSub.content.contributions[0]).toMatchObject({
    contributorName: '干事1',
    content: { note: '已剪辑完成', location: 'NAS://video/final.mp4' }
  });

  const byOffice = await runAction(
    deliveryActions,
    store,
    'office-openid',
    'delivery.listSubmissions',
    {}
  );
  const officeFinal = byOffice.submissions.find((s) => s._id === submissionId);
  expect(officeFinal.submittedByName).toBe('干事1');
  expect(officeFinal.content.contributions[0].contributorName).toBe('干事1');
  expect(officeFinal.content.contributions[0].content.location).toBeUndefined();
});
