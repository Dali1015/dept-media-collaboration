/**
 * R09 回归测试：素材位置不得经由审计副本泄漏。
 * - 写入时剥离 content.location/rawUrl/storageUrl；
 * - 查询时按业务对象字段权限递归裁剪 before/after。
 */

const deliveryActions = require('../../cloudfunctions/delivery/logic').actions;
const auditActions = require('../../cloudfunctions/audit/logic').actions;
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const { FakeStore } = require('../helpers/fake-store');
const { ROLES } = require('../../cloudfunctions/_shared/constants');

function member(mid, roles) {
  return { _id: mid, name: mid, department: 'image', roles, status: 'active' };
}

function seedBase(extra = {}) {
  return new FakeStore(
    Object.assign(
      {
        members: [
          member('office', [ROLES.ADMIN_DEPARTMENT]),
          member('director', [ROLES.IMAGE_DIRECTOR]),
          member('staff', [ROLES.IMAGE_STAFF])
        ],
        wechatBindings: [
          { _id: 'b-office', memberId: 'office', openid: 'office-openid', status: 'active' },
          { _id: 'b-director', memberId: 'director', openid: 'director-openid', status: 'active' },
          { _id: 'b-staff', memberId: 'staff', openid: 'staff-openid', status: 'active' }
        ],
        activities: [],
        tasks: [],
        taskParticipants: [],
        submissions: [],
        auditLogs: []
      },
      extra
    )
  );
}

test('R09：个人贡献写入审计时剥离素材位置字段', async () => {
  const store = seedBase({
    activities: [
      {
        _id: 'act1',
        reviewStatus: 'accepted',
        closeStatus: 'open',
        majorChangeStatus: 'none',
        type: 'original'
      }
    ],
    tasks: [
      {
        _id: 't1',
        activityId: 'act1',
        name: '摄影',
        category: 'photo',
        deliverables: ['photo'],
        mode: 'assigned',
        quota: 2,
        publishStatus: 'published',
        status: 'executing',
        required: true,
        deliverOwnerId: 'staff'
      }
    ],
    taskParticipants: [
      { _id: 'p1', taskId: 't1', memberId: 'staff', state: 'active', isDeliverOwner: true }
    ]
  });

  await runAction(deliveryActions, store, 'staff-openid', 'delivery.submitContribution', {
    taskId: 't1',
    content: { location: '保密拍摄点', rawUrl: '内部原片地址', note: '交付说明' }
  });

  const logs = await store.find('auditLogs', { type: 'contribution_submit' });
  expect(logs.length).toBe(1);
  expect(logs[0].after.content.location).toBeUndefined();
  expect(logs[0].after.content.rawUrl).toBeUndefined();
  expect(logs[0].after.content.note).toBe('交付说明');
});

test('R09：行政查询审计时按 submission 权限裁剪，负责人仍可见获准字段', async () => {
  const store = seedBase({
    auditLogs: [
      {
        _id: 'a1',
        actorId: 'staff',
        roleAtOp: [ROLES.IMAGE_STAFF],
        type: 'contribution_submit',
        objectType: 'submission',
        objectId: 's1',
        result: 'success',
        before: null,
        after: { version: 1, content: { location: '保密拍摄点', note: '交付说明' } },
        occurredAt: new Date()
      }
    ]
  });

  const asOffice = await runAction(auditActions, store, 'office-openid', 'audit.query', {});
  expect(asOffice.items.length).toBe(1);
  expect(asOffice.items[0].after.content.location).toBeUndefined();
  expect(asOffice.items[0].after.content.note).toBe('交付说明');
  expect(asOffice.items[0].after.version).toBe(1);

  const asDirector = await runAction(auditActions, store, 'director-openid', 'audit.query', {});
  expect(asDirector.items.length).toBe(1);
  expect(asDirector.items[0].after.content.location).toBe('保密拍摄点');
});
