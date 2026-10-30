/**
 * CR-001 US3 契约测试：任务详情指导与个人自查（CR001-FR-015—018）。
 */

const guidanceActions = require('../../cloudfunctions/guidance/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function snapshotDoc(over = {}) {
  return Object.assign(
    {
      _id: 'task1',
      taskId: 'task1',
      activityId: 'act1',
      applicable: true,
      matched: true,
      reason: null,
      typeId: 'type1',
      typeName: '迎新晚会',
      templateId: 'tpl1',
      templateName: '迎新拍摄 V1',
      templateVersion: 1,
      frames: [
        {
          frameId: 'f1',
          order: 1,
          title: '主舞台全景',
          description: '保留舞台边缘',
          samples: [{ sampleId: 's1', fileId: 'cloud://sample/main.jpg', sourceNote: '实拍' }],
          checklistItems: [
            { itemId: 'c1', text: '检查白平衡' },
            { itemId: 'c2', text: '确认舞台边缘完整' }
          ]
        }
      ],
      checklistItems: [
        { itemId: 'c1', text: '检查白平衡' },
        { itemId: 'c2', text: '确认舞台边缘完整' }
      ],
      publishedAt: new Date(),
      generatedBy: 'director',
      publishAction: 'publish_first_full_set'
    },
    over
  );
}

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
            _id: 'office',
            name: '行政',
            department: 'office',
            roles: [ROLES.ADMIN_DEPARTMENT],
            status: 'active'
          },
          {
            _id: 'staff1',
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
          },
          {
            _id: 'staff3',
            name: '丙',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          }
        ],
        wechatBindings: [
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
          { _id: 'b-staff1', memberId: 'staff1', openid: 'staff1-openid', status: 'active' },
          { _id: 'b-staff2', memberId: 'staff2', openid: 'staff2-openid', status: 'active' },
          { _id: 'b-staff3', memberId: 'staff3', openid: 'staff3-openid', status: 'active' }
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
            requiredTaskIds: ['task1']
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
            quota: 2,
            required: true,
            status: 'executing',
            publishStatus: 'published',
            deliverOwnerId: 'staff1',
            allTimeParticipantMemberIds: ['staff1', 'staff2']
          }
        ],
        taskParticipants: [
          { _id: 'p1', taskId: 'task1', memberId: 'staff1', state: 'active', isDeliverOwner: true },
          { _id: 'p2', taskId: 'task1', memberId: 'staff2', state: 'active' }
        ],
        taskGuidanceSnapshots: [snapshotDoc()],
        taskCheckStates: []
      },
      over
    )
  );
}

test('干事可查看授权任务的指导并独立记录本人自查', async () => {
  const store = seed();

  const view1 = await runAction(guidanceActions, store, 'staff1-openid', 'guidance.taskGuidance', {
    taskId: 'task1'
  });
  expect(view1.applicable).toBe(true);
  expect(view1.readOnly).toBe(false);
  expect(view1.snapshot.frames.length).toBe(1);
  expect(view1.snapshot.frames[0].samples[0].fileId).toBe('cloud://sample/main.jpg');
  expect(view1.myCheck.checks).toEqual({});

  await runAction(guidanceActions, store, 'staff1-openid', 'guidance.setCheck', {
    taskId: 'task1',
    itemId: 'c1',
    checked: true
  });
  await runAction(guidanceActions, store, 'staff2-openid', 'guidance.setCheck', {
    taskId: 'task1',
    itemId: 'c2',
    checked: true
  });

  const view1After = await runAction(
    guidanceActions,
    store,
    'staff1-openid',
    'guidance.taskGuidance',
    {
      taskId: 'task1'
    }
  );
  const view2After = await runAction(
    guidanceActions,
    store,
    'staff2-openid',
    'guidance.taskGuidance',
    {
      taskId: 'task1'
    }
  );
  expect(view1After.myCheck.checks).toEqual({ c1: true });
  expect(view2After.myCheck.checks).toEqual({ c2: true });
});

test('非任务成员、纯管理员不能读取或代勾', async () => {
  const store = seed();
  await expect(
    runAction(guidanceActions, store, 'staff3-openid', 'guidance.taskGuidance', { taskId: 'task1' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

  await expect(
    runAction(guidanceActions, store, 'director-openid', 'guidance.setCheck', {
      taskId: 'task1',
      itemId: 'c1',
      checked: true
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('负责人可查看成员自查，行政仅得匹配摘要', async () => {
  const store = seed();
  await runAction(guidanceActions, store, 'staff1-openid', 'guidance.setCheck', {
    taskId: 'task1',
    itemId: 'c1',
    checked: true
  });

  const asDirector = await runAction(
    guidanceActions,
    store,
    'director-openid',
    'guidance.taskGuidance',
    {
      taskId: 'task1'
    }
  );
  expect(asDirector.checks.length).toBe(1);
  expect(asDirector.checks[0].checks.c1).toBe(true);

  const asOffice = await runAction(
    guidanceActions,
    store,
    'office-openid',
    'guidance.taskGuidance',
    {
      taskId: 'task1'
    }
  );
  expect(asOffice.snapshot.templateName).toBe('迎新拍摄 V1');
  expect(asOffice.snapshot.frames).toBeUndefined();
  expect(asOffice.myCheck).toBeUndefined();
  expect(asOffice.checks).toBeUndefined();
});

test('任务完成或活动关闭后自查只读，修改被拒', async () => {
  const store = seed({
    tasks: [
      {
        _id: 'task1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 2,
        required: true,
        status: 'done',
        publishStatus: 'published',
        deliverOwnerId: 'staff1'
      }
    ],
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'closed',
        majorChangeStatus: 'none',
        guidanceTypeId: 'type1',
        firstPublishedAt: new Date(),
        requiredTaskIds: ['task1']
      }
    ]
  });

  const view = await runAction(guidanceActions, store, 'staff1-openid', 'guidance.taskGuidance', {
    taskId: 'task1'
  });
  expect(view.readOnly).toBe(true);

  await expect(
    runAction(guidanceActions, store, 'staff1-openid', 'guidance.setCheck', {
      taskId: 'task1',
      itemId: 'c1',
      checked: true
    })
  ).rejects.toMatchObject({ code: 'GUIDE_BAD_STATE' });
});

test('无匹配指导时不能勾选；条目不属于快照被拒', async () => {
  const store = seed({
    taskGuidanceSnapshots: [snapshotDoc({ matched: false, reason: 'no_type' })]
  });

  await expect(
    runAction(guidanceActions, store, 'staff1-openid', 'guidance.setCheck', {
      taskId: 'task1',
      itemId: 'c1',
      checked: true
    })
  ).rejects.toMatchObject({ code: 'GUIDE_NOT_MATCHED' });

  const matchedStore = seed();
  await expect(
    runAction(guidanceActions, matchedStore, 'staff1-openid', 'guidance.setCheck', {
      taskId: 'task1',
      itemId: 'unknown',
      checked: true
    })
  ).rejects.toMatchObject({ code: 'GUIDE_ITEM_INVALID' });
});
