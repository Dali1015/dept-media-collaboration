/**
 * CR-001 US1 契约测试：指导类型与模板维护（CR001-FR-001—005、011）。
 */

const guidanceActions = require('../../cloudfunctions/guidance/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function seed(extra = {}) {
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
        guidanceTypes: [],
        guidanceTemplates: [],
        guidanceEnabled: [],
        auditLogs: []
      },
      extra
    )
  );
}

function frames(sampleVerified = true) {
  return [
    {
      order: 1,
      title: '主舞台全景',
      description: '从左后方拍摄全景，保留舞台边缘',
      checklistItems: [{ text: '检查白平衡' }, { text: '确认舞台边缘完整' }],
      samples: [{ fileId: 'cloud://sample/main-stage.jpg', verified: sampleVerified }]
    }
  ];
}

async function createType(store, name) {
  return runAction(guidanceActions, store, 'director-openid', 'guidance.createType', { name });
}

async function saveTemplate(store, typeId, name, frameList, templateId) {
  return runAction(guidanceActions, store, 'director-openid', 'guidance.saveTemplate', {
    templateId,
    typeId,
    name,
    frames: frameList
  });
}

test('负责人可建类型与模板；干事与行政不可维护', async () => {
  const store = seed();
  const { typeId } = await createType(store, '迎新晚会');
  const saved = await saveTemplate(store, typeId, '迎新拍摄 V1', frames(false));
  expect(saved.version).toBe(1);
  expect(saved.status).toBe('draft');

  await expect(
    runAction(guidanceActions, store, 'staff-openid', 'guidance.createType', { name: '越权类型' })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

  await expect(
    runAction(guidanceActions, store, 'office-openid', 'guidance.saveTemplate', {
      typeId,
      name: '行政模板',
      frames: frames(true)
    })
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});

test('关键画面缺少已核验真实样片时不得启用', async () => {
  const store = seed();
  const { typeId } = await createType(store, '迎新晚会');
  const saved = await saveTemplate(store, typeId, '迎新拍摄 V1', frames(false));

  await expect(
    runAction(guidanceActions, store, 'director-openid', 'guidance.enableTemplate', {
      templateId: saved.templateId
    })
  ).rejects.toMatchObject({ code: 'GUIDE_MISSING_SAMPLE' });

  expect((await store.get('guidanceTemplates', saved.templateId)).status).toBe('draft');
  expect((await store.get('guidanceEnabled', typeId)) || null).toBeNull();
});

test('补已核验样片后可启用，且同类型只保留一份启用模板', async () => {
  const store = seed();
  const { typeId } = await createType(store, '迎新晚会');
  const first = await saveTemplate(store, typeId, '迎新拍摄 V1', frames(true));

  const enabled = await runAction(
    guidanceActions,
    store,
    'director-openid',
    'guidance.enableTemplate',
    {
      templateId: first.templateId
    }
  );
  expect(enabled.version).toBe(1);
  expect((await store.get('guidanceTemplates', first.templateId)).status).toBe('enabled');
  expect((await store.get('guidanceEnabled', typeId)).templateId).toBe(first.templateId);

  const second = await saveTemplate(store, typeId, '迎新拍摄 V2', frames(true));
  await runAction(guidanceActions, store, 'director-openid', 'guidance.enableTemplate', {
    templateId: second.templateId
  });

  expect((await store.get('guidanceTemplates', first.templateId)).status).toBe('disabled');
  expect((await store.get('guidanceTemplates', second.templateId)).status).toBe('enabled');
  const enabledIndex = await store.get('guidanceEnabled', typeId);
  expect(enabledIndex.templateId).toBe(second.templateId);
});

test('保存已启用模板会递增版本且保持启用；停用清空启用索引', async () => {
  const store = seed();
  const { typeId } = await createType(store, '迎新晚会');
  const saved = await saveTemplate(store, typeId, '迎新拍摄 V1', frames(true));
  await runAction(guidanceActions, store, 'director-openid', 'guidance.enableTemplate', {
    templateId: saved.templateId
  });

  const updated = await saveTemplate(
    store,
    typeId,
    '迎新拍摄 V1.1',
    frames(true),
    saved.templateId
  );
  expect(updated.version).toBe(2);
  expect(updated.status).toBe('enabled');

  await runAction(guidanceActions, store, 'director-openid', 'guidance.disableTemplate', {
    templateId: saved.templateId
  });
  expect((await store.get('guidanceTemplates', saved.templateId)).status).toBe('disabled');
  const enabledIndex = await store.get('guidanceEnabled', typeId);
  expect(enabledIndex.templateId).toBeNull();
});

test('模板维护写审计，类型列表按角色裁剪', async () => {
  const store = seed();
  const { typeId } = await createType(store, '迎新晚会');
  const saved = await saveTemplate(store, typeId, '迎新拍摄 V1', frames(true));
  await runAction(guidanceActions, store, 'director-openid', 'guidance.enableTemplate', {
    templateId: saved.templateId
  });

  const logs = await store.find('auditLogs', {});
  const types = logs.map((l) => l.type);
  expect(types).toEqual(
    expect.arrayContaining([
      'guidance_type_create',
      'guidance_template_save',
      'guidance_template_enable'
    ])
  );

  const asDirector = await runAction(
    guidanceActions,
    store,
    'director-openid',
    'guidance.listTypes',
    {}
  );
  expect(asDirector.types[0].name).toBe('迎新晚会');
  await expect(
    runAction(guidanceActions, store, 'office-openid', 'guidance.listTypes', {})
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });

  await expect(
    runAction(guidanceActions, store, 'staff-openid', 'guidance.listTypes', {})
  ).rejects.toMatchObject({ code: 'AUTH_DENIED' });
});
