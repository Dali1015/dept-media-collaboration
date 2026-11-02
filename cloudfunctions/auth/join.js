/** CR-003：成员申请与唯一管理员审批，事务内仅按文档 ID 读写。 */
const { CODES, fail } = require('./shared/errors');
const { ROLES, ROLES_LIST, DEPARTMENTS_LIST } = require('./shared/constants');
const { joinApplicationId, joinMemberId, bindingId } = require('./shared/ids');
const { OWNER_CONFIG_ID } = require('./shared/profile');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');

function publicApplication(doc) {
  if (!doc) return null;
  const fields = [
    '_id',
    'name',
    'requestedDepartment',
    'version',
    'status',
    'submittedAt',
    'decidedAt',
    'reason',
    'memberId',
    'department',
    'roles',
    'linkMode'
  ];
  return Object.fromEntries(fields.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]]));
}

async function ownApplication(store, openid) {
  return publicApplication(await store.get('joinApplications', joinApplicationId(openid)));
}

async function ownerMember(store, expectedId) {
  const config = await store.get('configs', OWNER_CONFIG_ID);
  const id = config && config.value && config.value.memberId;
  const owner = id && (await store.get('members', id));
  if (
    !owner ||
    owner.status !== 'active' ||
    !(owner.roles || []).includes(ROLES.ADMIN) ||
    (expectedId && id !== expectedId)
  )
    fail(CODES.AUTH_DENIED, 'active owner required');
  return owner;
}

// 兼容历史随机 ID 绑定；新写入均争用确定性绑定 ID 和成员文档。
async function bindingPreview(store, openid, memberId) {
  const byOpenid = await store.find('wechatBindings', { openid });
  const byMember = memberId
    ? await store.find('wechatBindings', { memberId, status: 'active' })
    : [];
  return [...new Map(byOpenid.concat(byMember).map((b) => [b._id, b])).values()];
}

async function assertUnbound(t, openid, preview, memberId) {
  const current = await t.get('wechatBindings', bindingId(openid));
  const bindings = current ? [current] : [];
  for (const prior of preview) {
    const fresh = await t.get('wechatBindings', prior._id);
    if (fresh) bindings.push(fresh);
  }
  for (const b of bindings) {
    if (b.openid === openid) {
      const member = await t.get('members', b.memberId);
      if (member && member.status !== 'active') fail(CODES.AUTH_DISABLED, 'member disabled');
      if (b.status === 'active') fail(CODES.JOIN_ALREADY_BOUND, 'openid already bound');
    }
    if (memberId && b.memberId === memberId && b.status === 'active') {
      fail(CODES.JOIN_TARGET_UNAVAILABLE, 'member already bound');
    }
  }
}

function assertVersion(doc, version) {
  if (!doc || doc.version !== version) fail(CODES.JOIN_STALE, 'refresh application');
}

function validIdentity(department, roles) {
  if (!DEPARTMENTS_LIST.includes(department)) fail(CODES.GEN_INVALID, 'invalid department');
  if (
    !Array.isArray(roles) ||
    !roles.length ||
    roles.some((r) => r === ROLES.ADMIN || !ROLES_LIST.includes(r))
  ) {
    fail(CODES.CONF_BAD_ROLE, 'business roles required');
  }
  return [...new Set(roles)];
}

const actions = {
  'auth.submitJoinApplication': async (store, ctx, args) => {
    if (!ctx.openid) fail(CODES.AUTH_NOT_BOUND, 'platform identity required');
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (!name || name.length > 40 || !DEPARTMENTS_LIST.includes(args.requestedDepartment)) {
      fail(CODES.GEN_INVALID, 'name and department required');
    }
    const id = joinApplicationId(ctx.openid);
    const preview = await bindingPreview(store, ctx.openid);
    return store.runTransaction(async (t) => {
      await assertUnbound(t, ctx.openid, preview);
      const existing = await t.get('joinApplications', id);
      if (existing && existing.status === 'pending')
        return { application: publicApplication(existing) };
      if (existing && existing.status === 'approved') {
        fail(CODES.JOIN_ALREADY_BOUND, 'contact admin for rebinding');
      }
      const owner = await ownerMember(t);
      const doc = {
        openid: ctx.openid,
        name,
        requestedDepartment: args.requestedDepartment,
        version: existing ? existing.version + 1 : 1,
        status: 'pending',
        submittedAt: new Date()
      };
      const saved = await t.setDoc('joinApplications', id, doc);
      await writeAudit(t, {
        type: 'join_submit',
        objectType: 'joinApplication',
        objectId: id,
        before: publicApplication(existing),
        after: publicApplication(saved)
      });
      await writeNotify(t, {
        eventId: 'join:' + id + ':' + doc.version,
        recipients: [owner._id],
        type: 'join_pending',
        summary: { applicationId: id, name, requestedDepartment: args.requestedDepartment }
      });
      return { application: publicApplication(saved) };
    });
  },

  'auth.listJoinApplications': async (store) => {
    const [members, bindings] = await Promise.all([
      store.find('members', { status: 'active' }),
      store.find('wechatBindings', { status: 'active' })
    ]);
    const bound = new Set(bindings.map((b) => b.memberId));
    const unboundMembers = members
      .filter(
        (m) => !m.bindingOpenid && !bound.has(m._id) && !(m.roles || []).includes(ROLES.ADMIN)
      )
      .map((m) => ({
        _id: m._id,
        name: m.name,
        department: m.department,
        roles: m.roles
      }));
    const items = await store.find('joinApplications', { status: 'pending' });
    items.sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));
    return { items: items.map(publicApplication), unboundMembers };
  },

  'auth.approveJoinApplications': async (store, ctx, args) => {
    const roles = validIdentity(args.department, args.roles);
    const items = args.items;
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 5 ||
      items.some(
        (i) =>
          !i ||
          typeof i.applicationId !== 'string' ||
          !i.applicationId ||
          !Number.isInteger(i.version) ||
          i.version < 1 ||
          (i.existingMemberId !== undefined &&
            (typeof i.existingMemberId !== 'string' || !i.existingMemberId))
      )
    ) {
      fail(CODES.GEN_INVALID, 'invalid batch');
    }
    const ids = items.map((i) => i.applicationId);
    const targetIds = items.filter((i) => i.existingMemberId).map((i) => i.existingMemberId);
    if (new Set(ids).size !== ids.length || new Set(targetIds).size !== targetIds.length) {
      fail(CODES.GEN_INVALID, 'duplicate application or member');
    }
    const previews = [];
    for (const item of items) {
      const app = await store.get('joinApplications', item.applicationId);
      assertVersion(app, item.version);
      previews.push({ bindings: await bindingPreview(store, app.openid, item.existingMemberId) });
    }
    return store.runTransaction(async (transaction) => {
      // 云端每事务最多100次操作，保留余量；遗留绑定异常多时整批回滚。
      let operations = 0;
      const t = Object.fromEntries(
        ['get', 'insert', 'update', 'setDoc'].map((method) => [
          method,
          (...params) => {
            if (++operations > 95) fail(CODES.GEN_INVALID, 'reduce batch size');
            return transaction[method](...params);
          }
        ])
      );
      await ownerMember(t, ctx.memberId);
      const results = [];
      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const app = await t.get('joinApplications', item.applicationId);
        assertVersion(app, item.version);
        if (app.status === 'approved') {
          results.push({ applicationId: app._id, memberId: app.memberId, status: 'approved' });
          continue; // 同轮重试不变更账号，尤其不恢复停用。
        }
        if (app.status !== 'pending') fail(CODES.JOIN_STALE, 'not pending');
        const memberId = item.existingMemberId || joinMemberId(app._id);
        const member = await t.get('members', memberId);
        if (
          item.existingMemberId
            ? !member ||
              member.status !== 'active' ||
              member.bindingOpenid ||
              (member.roles || []).includes(ROLES.ADMIN)
            : !!member
        ) {
          fail(CODES.JOIN_TARGET_UNAVAILABLE, 'target unavailable');
        }
        await assertUnbound(t, app.openid, previews[idx].bindings, memberId);
        const now = new Date();
        const patch = {
          department: args.department,
          roles,
          bindingOpenid: app.openid,
          joinApplicationId: app._id
        };
        if (member) await t.update('members', memberId, patch);
        else
          await t.setDoc('members', memberId, {
            ...patch,
            name: app.name,
            status: 'active',
            createdBy: ctx.memberId
          });
        await t.setDoc('wechatBindings', bindingId(app.openid), {
          memberId,
          openid: app.openid,
          status: 'active',
          boundAt: now,
          joinApplicationId: app._id
        });
        const decision = {
          status: 'approved',
          memberId,
          department: args.department,
          roles,
          linkMode: member ? 'existing' : 'new',
          decidedAt: now,
          decidedBy: ctx.memberId,
          reason: null
        };
        await t.update('joinApplications', app._id, decision);
        await writeAudit(t, {
          actorId: ctx.memberId,
          roleAtOp: ctx.roles,
          type: 'join_approve',
          objectType: 'joinApplication',
          objectId: app._id,
          before: publicApplication(app),
          after: { ...decision, version: app.version }
        });
        await writeNotify(t, {
          eventId: 'join-approved:' + app._id + ':' + app.version,
          recipients: [memberId],
          type: 'join_approved',
          summary: { department: args.department, roles, result: 'approved' }
        });
        results.push({ applicationId: app._id, memberId, status: 'approved' });
      }
      return { items: results };
    });
  },

  'auth.rejectJoinApplication': async (store, ctx, args) => {
    const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
    if (
      !reason ||
      reason.length > 200 ||
      typeof args.applicationId !== 'string' ||
      !Number.isInteger(args.version)
    ) {
      fail(CODES.GEN_INVALID, 'reason and current version required');
    }
    return store.runTransaction(async (t) => {
      await ownerMember(t, ctx.memberId);
      const app = await t.get('joinApplications', args.applicationId);
      assertVersion(app, args.version);
      if (app.status === 'rejected') return { application: publicApplication(app) };
      if (app.status !== 'pending') fail(CODES.JOIN_STALE, 'not pending');
      const patch = { status: 'rejected', reason, decidedAt: new Date(), decidedBy: ctx.memberId };
      await t.update('joinApplications', app._id, patch);
      const after = publicApplication({ ...app, ...patch });
      await writeAudit(t, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'join_reject',
        objectType: 'joinApplication',
        objectId: app._id,
        before: publicApplication(app),
        after,
        reason
      });
      return { application: after };
    });
  }
};

module.exports = { actions, ownApplication };
