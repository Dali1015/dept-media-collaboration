/**
 * CR-001 US2 契约测试：发布匹配与快照（CR001-FR-007—014、019/020/025）。
 */

const taskActions = require('../../cloudfunctions/task/logic').actions;
const supplementActions = require('../../cloudfunctions/supplement/logic').actions;
const guidanceActions = require('../../cloudfunctions/guidance/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function templateDoc(over = {}) {
  return Object.assign(
    {
      _id: 'tpl1',
      typeId: 'type1',
      name: '迎新拍摄 V1',
      version: 1,
      status: 'enabled',
      frames: [
        {
          frameId: 'f1',
          order: 1,
          title: '主舞台全景',
          description: '保留舞台边缘',
          samples: [
            {
              sampleId: 's1',
              fileId: 'cloud://sample/main-stage-v1.jpg',
              sourceNote: '上一届实拍',
              verifiedBy: 'director',
              verifiedAt: new Date()
            }
          ],
          checklistItems: [{ itemId: 'c1', text: '检查白平衡' }]
        }
      ]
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
            _id: 'staff',
            name: '干事',
            department: 'image',
            roles: [ROLES.IMAGE_STAFF],
            status: 'active'
          }
        ],
        wechatBindings: [
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
          { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
        ],
        guidanceTypes: [{ _id: 'type1', name: '迎新晚会', status: 'active' }],
        guidanceTemplates: [templateDoc()],
        guidanceEnabled: [{ _id: 'type1', typeId: 'type1', templateId: 'tpl1' }],
        activities: [
          {
            _id: 'act1',
            type: 'original',
            reviewStatus: 'accepted',
            closeStatus: 'open',
            majorChangeStatus: 'none',
            guidanceTypeId: 'type1',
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
            status: 'pending_arrange',
            publishStatus: 'draft',
            deliverOwnerId: 'staff'
          },
          {
            _id: 'task2',
            activityId: 'act1',
            name: '摄影补位',
            category: 'photo',
            deliverables: ['photo'],
            mode: 'assigned',
            quota: 1,
            required: true,
            status: 'pending_arrange',
            publishStatus: 'draft',
            deliverOwnerId: 'staff'
          }
        ],
        taskParticipants: [],
        taskGuidanceSnapshots: []
      },
      over
    )
  );
}

test('有启用模板时发布任务生成完整快照', async () => {
  const store = seed();
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });

  const snap = await store.get('taskGuidanceSnapshots', 'task1');
  expect(snap.matched).toBe(true);
  expect(snap.typeName).toBe('迎新晚会');
  expect(snap.templateName).toBe('迎新拍摄 V1');
  expect(snap.templateVersion).toBe(1);
  expect(snap.frames.length).toBe(1);
  expect(snap.frames[0].samples[0].fileId).toBe('cloud://sample/main-stage-v1.jpg');
  expect(snap.frames[0].samples[0].verifiedBy).toBeUndefined();
  expect(snap.checklistItems).toEqual([{ itemId: 'c1', text: '检查白平衡' }]);
  expect((await store.get('tasks', 'task1')).publishStatus).toBe('published');
});

test('模板更新后旧快照不变，范围新增任务使用新版本', async () => {
  const store = seed();
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });

  await runAction(guidanceActions, store, 'director-openid', 'guidance.saveTemplate', {
    templateId: 'tpl1',
    typeId: 'type1',
    name: '迎新拍摄 V2',
    frames: [
      {
        order: 1,
        title: '主舞台全景',
        description: '新增侧机位要求',
        checklistItems: [{ text: '检查双机位同步' }],
        samples: [{ fileId: 'cloud://sample/main-stage-v2.jpg', verified: true }]
      }
    ]
  });

  await runAction(taskActions, store, 'director-openid', 'task.changeScope', {
    activityId: 'act1',
    added: ['task2'],
    removed: [],
    reason: '补充摄影'
  });

  const oldSnap = await store.get('taskGuidanceSnapshots', 'task1');
  const newSnap = await store.get('taskGuidanceSnapshots', 'task2');
  expect(oldSnap.templateName).toBe('迎新拍摄 V1');
  expect(oldSnap.templateVersion).toBe(1);
  expect(oldSnap.frames[0].samples[0].fileId).toBe('cloud://sample/main-stage-v1.jpg');
  expect(newSnap.templateName).toBe('迎新拍摄 V2');
  expect(newSnap.templateVersion).toBe(2);
  expect(newSnap.frames[0].samples[0].fileId).toBe('cloud://sample/main-stage-v2.jpg');
});

test('无类型/无启用模板时记录未匹配原因且发布成功', async () => {
  const noTypeStore = seed({
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        requiredTaskIds: ['task1']
      }
    ]
  });
  await runAction(taskActions, noTypeStore, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });
  const noTypeSnap = await noTypeStore.get('taskGuidanceSnapshots', 'task1');
  expect(noTypeSnap.matched).toBe(false);
  expect(noTypeSnap.reason).toBe('no_type');

  const disabledStore = seed({
    guidanceEnabled: [{ _id: 'type1', typeId: 'type1', templateId: null }]
  });
  await runAction(taskActions, disabledStore, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });
  const disabledSnap = await disabledStore.get('taskGuidanceSnapshots', 'task1');
  expect(disabledSnap.matched).toBe(false);
  expect(disabledSnap.reason).toBe('no_enabled_template');
  expect((await disabledStore.get('tasks', 'task1')).publishStatus).toBe('published');
});

test('停用模板后新发布任务明确未匹配', async () => {
  const store = seed();
  await runAction(guidanceActions, store, 'director-openid', 'guidance.disableTemplate', {
    templateId: 'tpl1'
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });
  const snap = await store.get('taskGuidanceSnapshots', 'task1');
  expect(snap.matched).toBe(false);
  expect(snap.reason).toBe('no_enabled_template');
});

test('纯摄像/纯剪辑任务不生成指导快照', async () => {
  const store = seed({
    tasks: [
      {
        _id: 'task1',
        activityId: 'act1',
        name: '摄像',
        category: 'video',
        deliverables: ['raw_video'],
        mode: 'assigned',
        quota: 1,
        required: true,
        status: 'pending_arrange',
        publishStatus: 'draft'
      }
    ]
  });
  await runAction(taskActions, store, 'director-openid', 'task.publishFirstFullSet', {
    activityId: 'act1',
    taskIds: ['task1']
  });
  expect(await store.get('taskGuidanceSnapshots', 'task1')).toBeNull();
});

test('已关闭原活动的补充摄影任务按自身类型匹配当前模板', async () => {
  const store = seed({
    activities: [
      {
        _id: 'origin',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'closed',
        majorChangeStatus: 'none',
        guidanceTypeId: 'type1',
        requiredTaskIds: []
      }
    ],
    tasks: [],
    taskParticipants: []
  });

  const { supplementActivityId } = await runAction(
    supplementActions,
    store,
    'office-openid',
    'supplement.create',
    {
      originActivityId: 'origin',
      requirement: '补拍主舞台'
    }
  );
  const supplement = await store.get('activities', supplementActivityId);
  expect(supplement.guidanceTypeId).toBe('type1');

  const { taskId } = await runAction(
    supplementActions,
    store,
    'director-openid',
    'supplement.accept',
    {
      supplementActivityId,
      taskSpec: {
        name: '补充摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 1
      }
    }
  );
  const snap = await store.get('taskGuidanceSnapshots', taskId);
  expect(snap.matched).toBe(true);
  expect(snap.publishAction).toBe('supplement_accept');
  expect((await store.get('activities', 'origin')).closeStatus).toBe('closed');
});
