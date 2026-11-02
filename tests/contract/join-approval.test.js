const { seed, call, invitation, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
const auditActions = require('../../cloudfunctions/audit/logic').actions;

const submit = (s, actor = 'applicant', name = '新成员') =>
  call(s, actor, 'auth.submitJoinApplication', { name, requestedDepartment: 'image' });
const approve = (s, applications, extra = {}) =>
  call(s, 'owner', 'auth.approveJoinApplications', {
    items: applications.map((a) => ({ applicationId: a._id, version: a.version })),
    department: 'image',
    roles: ['image_staff'],
    ...extra
  });

test('CR003 AC1～3：提交只创建本人申请，伪造权限不生效，重复提交不重复通知', async () => {
  const s = seed();
  const first = await call(s, 'applicant', 'auth.submitJoinApplication', {
    name: ' 新成员 ',
    requestedDepartment: 'image',
    openid: 'wx-owner',
    roles: ['admin']
  });
  const again = await submit(s);
  expect(again.application).toEqual(first.application);
  expect(first.application).toMatchObject({ name: '新成员', status: 'pending', version: 1 });
  expect(first.application.openid).toBeUndefined();
  const own = await call(s, 'applicant', 'auth.login');
  expect(own.application._id).toBe(first.application._id);
  expect((await call(s, 'stranger', 'auth.login')).application).toBeNull();
  expect((await s.find('members', {})).length).toBe(8);
  expect(await s.find('notifications', { type: 'join_pending' })).toHaveLength(1);
  expect((await s.find('notifications', { type: 'join_pending' }))[0].recipientId).toBe('owner');
  await expect(call(s, 'applicant', 'task.list')).rejects.toMatchObject({ code: 'AUTH_NOT_BOUND' });
});

test.each(['office', 'director', 'staff', 'otherAdmin', 'applicant'])(
  'AC6：%s 不能访问申请队列或批准',
  async (actor) => {
    const s = seed();
    const { application: a } = await submit(s);
    const code = actor === 'applicant' ? 'AUTH_NOT_BOUND' : 'AUTH_DENIED';
    await expect(call(s, actor, 'auth.listJoinApplications')).rejects.toMatchObject({ code });
    await expect(
      call(s, actor, 'auth.approveJoinApplications', {
        items: [{ applicationId: a._id, version: 1 }],
        department: 'image',
        roles: ['image_staff']
      })
    ).rejects.toMatchObject({ code });
  }
);

test('AC5、7、8、12：批准自动建档，最终权限由管理员决定，重试不重复写', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  await expect(approve(s, [a], { roles: ['admin'] })).rejects.toMatchObject({
    code: 'CONF_BAD_ROLE'
  });
  const result = await approve(s, [a], { department: 'office', roles: ['admin_department'] });
  const profile = await call(s, 'applicant', 'auth.login');
  expect(profile).toMatchObject({ bound: true, department: 'office', roles: ['admin_department'] });
  expect(await approve(s, [a])).toEqual(result);
  expect(await s.find('members', { name: '新成员' })).toHaveLength(1);
  expect(await s.find('auditLogs', { type: 'join_approve' })).toHaveLength(1);
  expect(await s.find('notifications', { type: 'join_approved' })).toHaveLength(1);
});

test('AC4、10：驳回必须有原因；本人可见；重提递增且旧审批失效', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  const args = { applicationId: a._id, version: 1, reason: '' };
  await expect(call(s, 'owner', 'auth.rejectJoinApplication', args)).rejects.toMatchObject({
    code: 'GEN_INVALID'
  });
  await call(s, 'owner', 'auth.rejectJoinApplication', { ...args, reason: '请填写真实姓名' });
  expect((await call(s, 'applicant', 'auth.login')).application.reason).toBe('请填写真实姓名');
  const { application: next } = await submit(s, 'applicant', '正确姓名');
  expect(next).toMatchObject({ status: 'pending', version: 2, name: '正确姓名' });
  await expect(approve(s, [a])).rejects.toMatchObject({ code: 'JOIN_STALE' });
  await approve(s, [next]);
  expect(await s.find('auditLogs', { type: 'join_submit' })).toHaveLength(2);
});

test('AC8：同名仍新建；显式关联保留原姓名、编号和任务历史', async () => {
  const s = seed();
  const { application: a } = await submit(s, 'applicant', 'target');
  const { application: b } = await submit(s, 'applicant2', '别名');
  const created = await approve(s, [a]);
  expect(created.items[0].memberId).not.toBe('target');
  await approve(s, [b], {
    items: [{ applicationId: b._id, version: 1, existingMemberId: 'target' }]
  });
  expect((await call(s, 'applicant2', 'auth.login')).memberId).toBe('target');
  expect((await s.get('members', 'target')).name).toBe('target');
});

test('AC9、11：批次中存在无效目标全部回滚，不能关联管理员、已绑定或停用成员', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  const { application: b } = await submit(s, 'applicant2');
  await s.update('members', 'target2', { status: 'disabled' });
  for (const target of ['owner', 'staff', 'target2', 'missing']) {
    await expect(
      approve(s, [a, b], {
        items: [
          { applicationId: a._id, version: 1 },
          { applicationId: b._id, version: 1, existingMemberId: target }
        ]
      })
    ).rejects.toMatchObject({ code: 'JOIN_TARGET_UNAVAILABLE' });
    expect((await s.get('joinApplications', a._id)).status).toBe('pending');
    expect(await s.find('auditLogs', { type: 'join_approve' })).toHaveLength(0);
  }
  expect((await approve(s, [a, b])).items).toHaveLength(2);
});

test('AC9、12：两份申请并发争同一已有档案，只能一份通过', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  const { application: b } = await submit(s, 'applicant2');
  const results = await Promise.allSettled(
    [a, b].map((x) =>
      approve(s, [x], { items: [{ applicationId: x._id, version: 1, existingMemberId: 'target' }] })
    )
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await s.find('wechatBindings', { memberId: 'target', status: 'active' })).toHaveLength(1);
});

test('AC13：旧邀请与新批准并发不能为同一微信建两个账号', async () => {
  const s = seed();
  const { application: a } = await submit(s, 'target');
  const inv = await call(s, 'owner', 'auth.issueInvitation', invitation());
  const results = await Promise.allSettled([
    approve(s, [a]),
    call(s, 'target', 'auth.bindInvitation', { token: inv.token })
  ]);
  expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  const fulfilled = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const ids = fulfilled.map((r) => r.memberId || r.items[0].memberId);
  expect(new Set(ids).size).toBe(1);
  expect((await call(s, 'owner', 'auth.listJoinApplications')).items).toHaveLength(0);
  expect(await s.find('wechatBindings', { openid: 'wx-target', status: 'active' })).toHaveLength(1);
});

test('AC5、9：已绑定或停用身份不能重新申请，通过重试不能恢复停用', async () => {
  const s = seed();
  await expect(submit(s, 'staff')).rejects.toMatchObject({ code: 'JOIN_ALREADY_BOUND' });
  const { application: a } = await submit(s);
  const { items } = await approve(s, [a]);
  await call(s, 'owner', 'member.disableMember', { memberId: items[0].memberId });
  await expect(submit(s)).rejects.toMatchObject({ code: 'AUTH_DISABLED' });
  await approve(s, [a]);
  expect((await call(s, 'applicant', 'auth.login')).disabled).toBe(true);
});

test('AC10：join 审计只有安全管理员可看，不向业务角色泄漏身份申请', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  await approve(s, [a]);
  const owner = await runAction(auditActions, s, 'wx-owner', 'audit.query', {});
  const office = await runAction(auditActions, s, 'wx-office', 'audit.query', {});
  expect(owner.items.filter((x) => x.type.startsWith('join_'))).toHaveLength(2);
  expect(office.items.some((x) => x.type.startsWith('join_'))).toBe(false);
  expect(JSON.stringify(owner)).not.toContain('wx-applicant');
  expect((await call(s, 'owner', 'auth.listJoinApplications')).items).toHaveLength(0);
});

test('缺少平台身份、超长姓名、非法部门、空/重复/超量批次被拒绝', async () => {
  const s = seed();
  await expect(
    runAction(groups.auth, s, null, 'auth.submitJoinApplication', {
      name: '张三',
      requestedDepartment: 'image'
    })
  ).rejects.toMatchObject({ code: 'AUTH_NOT_BOUND' });
  await expect(submit(s, 'applicant', '字'.repeat(41))).rejects.toMatchObject({
    code: 'GEN_INVALID'
  });
  await expect(
    call(s, 'applicant', 'auth.submitJoinApplication', {
      name: '张三',
      requestedDepartment: 'other'
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });
  const { application: a } = await submit(s);
  await expect(approve(s, [])).rejects.toMatchObject({ code: 'GEN_INVALID' });
  await expect(approve(s, [a, a])).rejects.toMatchObject({ code: 'GEN_INVALID' });
  await expect(approve(s, Array(6).fill(a))).rejects.toMatchObject({ code: 'GEN_INVALID' });
});

test('整批五人真实操作数量低于平台100次上限；提交或批准的审计失败整批回滚', async () => {
  const s = seed();
  const applications = [];
  for (let i = 0; i < 5; i++) applications.push((await submit(s, 'person' + i)).application);
  const transaction = s.runTransaction.bind(s);
  let operations = 0;
  s.runTransaction = (fn) =>
    transaction((t) =>
      fn(
        new Proxy(t, {
          get: (obj, key) =>
            typeof obj[key] === 'function'
              ? (...args) => {
                  operations++;
                  return obj[key](...args);
                }
              : obj[key]
        })
      )
    );
  await approve(s, applications);
  expect(operations).toBeLessThan(100);
  expect(await s.find('auditLogs', { type: 'join_approve' })).toHaveLength(5);
  const { application: a } = await submit(s, 'retryPerson');
  s.runTransaction = (fn) =>
    transaction((t) =>
      fn({
        ...t,
        insert: async (name, doc) => {
          if (name === 'auditLogs') throw new Error('simulated audit failure');
          return t.insert(name, doc);
        }
      })
    );
  await expect(approve(s, [a])).rejects.toThrow('simulated audit failure');
  expect((await s.get('joinApplications', a._id)).status).toBe('pending');
  expect(await s.find('wechatBindings', { openid: 'wx-retryPerson' })).toHaveLength(0);
  await expect(submit(s, 'rollbackPerson')).rejects.toThrow('simulated audit failure');
  expect(await s.find('joinApplications', { openid: 'wx-rollbackPerson' })).toHaveLength(0);
});

test('同一申请并发批准只写一次；同批重复关联目标、驳回后旧轮和撤销绑定停用均拒绝', async () => {
  const s = seed();
  const { application: a } = await submit(s);
  const results = await Promise.all([approve(s, [a]), approve(s, [a])]);
  expect(results[0]).toEqual(results[1]);
  expect(await s.find('auditLogs', { type: 'join_approve' })).toHaveLength(1);
  const { application: b } = await submit(s, 'applicant2');
  const { application: c } = await submit(s, 'applicant3');
  await expect(
    approve(s, [b, c], {
      items: [b, c].map((x) => ({ applicationId: x._id, version: 1, existingMemberId: 'target' }))
    })
  ).rejects.toMatchObject({ code: 'GEN_INVALID' });
  await call(s, 'owner', 'auth.rejectJoinApplication', {
    applicationId: b._id,
    version: 1,
    reason: '修改资料'
  });
  await submit(s, 'applicant2', '新资料');
  await expect(
    call(s, 'owner', 'auth.rejectJoinApplication', {
      applicationId: b._id,
      version: 1,
      reason: '旧操作'
    })
  ).rejects.toMatchObject({ code: 'JOIN_STALE' });
  await s.update('members', 'staff', { status: 'disabled' });
  await s.update('wechatBindings', 'b-staff', { status: 'revoked' });
  await expect(submit(s, 'staff')).rejects.toMatchObject({ code: 'AUTH_DISABLED' });
});

test('旧凭证先于审核使用后自动移出队列；后续批准只返回同一成员', async () => {
  const s = seed();
  const { application: a } = await submit(s, 'target');
  const inv = await call(s, 'owner', 'auth.issueInvitation', invitation());
  await call(s, 'target', 'auth.bindInvitation', { token: inv.token });
  expect((await call(s, 'owner', 'auth.listJoinApplications')).items).toHaveLength(0);
  expect((await approve(s, [a])).items[0].memberId).toBe('target');
  expect(await s.find('auditLogs', { type: 'join_approve' })).toHaveLength(1);
});
