/**
 * CR-001 集成测试：模板保存/停用与任务发布并发时，快照版本完整、不混用内容。
 */

const taskActions = require('../../cloudfunctions/task/logic').actions;
const guidanceActions = require('../../cloudfunctions/guidance/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed() {
  return new FakeStore({
    members: [
      {
        _id: 'director',
        name: '负责人',
        department: 'image',
        roles: [ROLES.IMAGE_DIRECTOR],
        status: 'active'
      }
    ],
    wechatBindings: [
      { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' }
    ],
    guidanceTypes: [{ _id: 'type1', name: '迎新晚会', status: 'active' }],
    guidanceTemplates: [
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
            title: '主舞台',
            description: '全景',
            samples: [
              {
                sampleId: 's1',
                fileId: 'cloud://sample/v1.jpg',
                verifiedBy: 'director',
                verifiedAt: new Date()
              }
            ],
            checklistItems: [{ itemId: 'c1', text: '检查白平衡' }]
          }
        ]
      }
    ],
    guidanceEnabled: [{ _id: 'type1', typeId: 'type1', templateId: 'tpl1' }],
    activities: [
      {
        _id: 'act1',
        type: 'original',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        guidanceTypeId: 'type1',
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
        quota: 1,
        required: true,
        status: 'pending_arrange',
        publishStatus: 'draft',
        deliverOwnerId: 'director'
      }
    ],
    taskGuidanceSnapshots: []
  });
}

test('模板保存与发布并发：快照只来自一个完整版本', async () => {
  const store = seed();
  const savePromise = runAction(
    guidanceActions,
    store,
    'director-openid',
    'guidance.saveTemplate',
    {
      templateId: 'tpl1',
      typeId: 'type1',
      name: '迎新拍摄 V2',
      frames: [
        {
          order: 1,
          title: '主舞台',
          description: '全景 + 侧机位',
          checklistItems: [{ text: '检查双机位同步' }],
          samples: [{ fileId: 'cloud://sample/v2.jpg', verified: true }]
        }
      ]
    }
  );
  const publishPromise = runAction(
    taskActions,
    store,
    'director-openid',
    'task.publishFirstFullSet',
    {
      activityId: 'act1',
      taskIds: ['task1']
    }
  );

  await Promise.all([savePromise, publishPromise]);

  const snap = await store.get('taskGuidanceSnapshots', 'task1');
  expect(snap.matched).toBe(true);
  expect([1, 2]).toContain(snap.templateVersion);
  if (snap.templateVersion === 1) {
    expect(snap.templateName).toBe('迎新拍摄 V1');
    expect(snap.frames[0].samples[0].fileId).toBe('cloud://sample/v1.jpg');
    expect(snap.frames[0].description).toBe('全景');
  } else {
    expect(snap.templateName).toBe('迎新拍摄 V2');
    expect(snap.frames[0].samples[0].fileId).toBe('cloud://sample/v2.jpg');
    expect(snap.frames[0].description).toBe('全景 + 侧机位');
  }
  expect((await store.get('tasks', 'task1')).publishStatus).toBe('published');
});

test('模板停用与发布并发：要么旧快照匹配，要么明确未匹配，不留半状态', async () => {
  const store = seed();
  const disablePromise = runAction(
    guidanceActions,
    store,
    'director-openid',
    'guidance.disableTemplate',
    {
      templateId: 'tpl1'
    }
  );
  const publishPromise = runAction(
    taskActions,
    store,
    'director-openid',
    'task.publishFirstFullSet',
    {
      activityId: 'act1',
      taskIds: ['task1']
    }
  );

  await Promise.all([disablePromise, publishPromise]);

  const snap = await store.get('taskGuidanceSnapshots', 'task1');
  const template = await store.get('guidanceTemplates', 'tpl1');
  expect(template.status).toBe('disabled');
  expect((await store.get('tasks', 'task1')).publishStatus).toBe('published');
  if (snap.matched) {
    expect(snap.templateVersion).toBe(1);
    expect(snap.frames[0].samples[0].fileId).toBe('cloud://sample/v1.jpg');
  } else {
    expect(snap.reason).toBe('no_enabled_template');
  }
});
