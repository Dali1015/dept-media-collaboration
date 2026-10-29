/**
 * task 云函数业务逻辑：任务创建、首次完整发布、范围变更、直接分派与人员调整。
 * 关联：TASK-001~010、CL-001/002/003/005/012/014/017、CLOSE-004、NFR-004。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MAJOR_CHANGE,
  MEMBER_STATUS,
  ROLES,
  TASK_CATEGORY,
  DELIVERABLES,
  TASK_MODE,
  TASK_PUBLISH,
  TASK_EXEC,
  PARTICIPANT_STATE,
  EXIT_STATUS
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { judgeAndClose } = require('./shared/autoClose');

async function getActivity(store, activityId) {
  const a = await store.get('activities', activityId);
  if (!a) fail(CODES.GEN_INVALID, 'activity not found');
  return a;
}

/** 任务操作仅允许「已承接、未关闭且未取消」的原活动（CL-002、CL-011）。 */
function assertAcceptedOpen(a) {
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.ACT_NOT_EDITABLE, 'activity closed');
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) fail(CODES.ACT_NOT_ACCEPTED, 'not accepted');
}

/** 待复核期间禁止新的必要范围发布（CL-011）。 */
function assertNoPendingMajorChange(a) {
  if (a.majorChangeStatus === MAJOR_CHANGE.PENDING) fail(CODES.TASK_BAD_STATE, 'major change pending');
}

/** 执行人员须为启用且具有影像部干事执行角色的成员（CL-003）。 */
function isActiveStaff(member) {
  return !!member && member.status === MEMBER_STATUS.ACTIVE && (member.roles || []).indexOf(ROLES.IMAGE_STAFF) >= 0;
}

function validCategory(c) {
  return Object.values(TASK_CATEGORY).indexOf(c) >= 0;
}
function validDeliverables(list) {
  return (
    Array.isArray(list) && list.length > 0 && list.every((d) => Object.values(DELIVERABLES).indexOf(d) >= 0)
  );
}
function validMode(m) {
  return Object.values(TASK_MODE).indexOf(m) >= 0;
}
function validQuota(q) {
  return typeof q === 'number' && q >= 1;
}

const actions = {
  /** VIEW-001、CL-010：按角色裁剪返回任务列表。 */
  'task.list': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    let tasks = await store.find('tasks', filter);

    // 干事仅看开放及本人相关任务；行政/负责人看全量（CL-010、VIEW-001）。
    const roles = ctx.roles || [];
    const staffOnly =
      roles.indexOf(ROLES.IMAGE_STAFF) >= 0 &&
      roles.indexOf(ROLES.IMAGE_DIRECTOR) < 0 &&
      roles.indexOf(ROLES.ADMIN_DEPARTMENT) < 0;
    if (staffOnly) {
      const participants = await store.find('taskParticipants', { memberId: ctx.memberId });
      const ownTaskIds = {};
      participants.forEach((p) => {
        ownTaskIds[p.taskId] = true;
      });
      tasks = tasks.filter(
        (t) =>
          (t.mode === TASK_MODE.OPEN_CLAIM && t.publishStatus === TASK_PUBLISH.PUBLISHED) ||
          ownTaskIds[t._id]
      );
    }

    const cropped = tasks.map((t) => cropDoc(ctx.roles, OBJECTS.TASK, t)).filter((t) => t != null);
    return { tasks: cropped };
  },

  /** TASK-001/002/003、CL-014：负责人创建整体小组或拆分任务（初始 draft）。 */
  'task.createTask': async (store, ctx, args) => {
    const { activityId, name, category, deliverables, mode, quota } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    if (!name) fail(CODES.GEN_INVALID, 'name required');
    if (!validCategory(category)) fail(CODES.GEN_INVALID, 'invalid category');
    if (!validDeliverables(deliverables)) fail(CODES.GEN_INVALID, 'invalid deliverables');
    const m = mode === undefined ? TASK_MODE.ASSIGNED : mode;
    if (!validMode(m)) fail(CODES.GEN_INVALID, 'invalid mode');
    const q = quota === undefined ? 1 : quota;
    if (!validQuota(q)) fail(CODES.GEN_INVALID, 'invalid quota');

    const a = await getActivity(store, activityId);
    assertAcceptedOpen(a);

    const task = await store.insert('tasks', {
      activityId,
      name,
      category,
      deliverables,
      mode: m,
      required: true,
      quota: q,
      status: TASK_EXEC.PENDING_ARRANGE,
      publishStatus: TASK_PUBLISH.DRAFT,
      deliverOwnerId: null,
      createdBy: ctx.memberId
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'task_create',
      objectType: 'task',
      objectId: task._id,
      result: 'success',
      after: { activityId, name, category, deliverables, mode: m, quota: q }
    });
    return { taskId: task._id };
  },

  /** TASK-010、CLOSE-001/004、CL-001：事务内一次性发布完整必要集合，记录 firstPublishedAt。 */
  'task.publishFirstFullSet': async (store, ctx, args) => {
    const { activityId, taskIds } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    if (!Array.isArray(taskIds) || taskIds.length === 0) fail(CODES.GEN_INVALID, 'taskIds required');

    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);
      if (a.firstPublishedAt) fail(CODES.ACT_BAD_STATE, 'already published');

      const now = new Date();
      // 完整性门槛：任何一项不满足即整体回滚，不部分发布（CLOSE-004）。
      for (const id of taskIds) {
        const t = await tx.get('tasks', id);
        if (!t) fail(CODES.GEN_INVALID, 'task not found: ' + id);
        if (t.activityId !== activityId) fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.DRAFT) fail(CODES.TASK_BAD_STATE, 'task not draft: ' + id);
      }
      for (const id of taskIds) {
        await tx.update('tasks', id, { publishStatus: TASK_PUBLISH.PUBLISHED, firstPublishedAt: now });
      }
      await tx.update('activities', activityId, { firstPublishedAt: now });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_publish_first_full_set',
        objectType: 'activity',
        objectId: activityId,
        result: 'success',
        after: { taskIds }
      });
    });
    return {};
  },

  /** CL-002、NFR-004：范围变更整体生效，历史不删；事务回滚保证不成半套。 */
  'task.changeScope': async (store, ctx, args) => {
    const { activityId, added, removed, replaced, reason } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    if (!reason) fail(CODES.GEN_INVALID, 'reason required');

    const addIds = Array.isArray(added) ? added.slice() : [];
    const removeIds = Array.isArray(removed) ? removed.slice() : [];
    if (Array.isArray(replaced)) {
      for (const r of replaced) {
        if (r && r.addTaskId) addIds.push(r.addTaskId);
        if (r && r.removeTaskId) removeIds.push(r.removeTaskId);
      }
    }
    if (addIds.length === 0 && removeIds.length === 0) fail(CODES.GEN_INVALID, 'no changes');

    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);

      const now = new Date();
      for (const id of removeIds) {
        const t = await tx.get('tasks', id);
        if (!t || t.activityId !== activityId) fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published: ' + id);
      }
      for (const id of addIds) {
        const t = await tx.get('tasks', id);
        if (!t || t.activityId !== activityId) fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.DRAFT) fail(CODES.TASK_BAD_STATE, 'task not draft: ' + id);
      }
      for (const id of removeIds) {
        await tx.update('tasks', id, { publishStatus: TASK_PUBLISH.REMOVED });
      }
      for (const id of addIds) {
        const t = await tx.get('tasks', id);
        await tx.update('tasks', id, {
          publishStatus: TASK_PUBLISH.PUBLISHED,
          firstPublishedAt: t.firstPublishedAt || now
        });
      }
      await judgeAndClose(tx, activityId);
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_change_scope',
        objectType: 'activity',
        objectId: activityId,
        result: 'success',
        before: { removed: removeIds, added: addIds },
        after: { removed: removeIds, added: addIds },
        reason
      });
    });
    return {};
  },

  /** TASK-004、CL-003：直接分派立即生效并通知，无接受审批。 */
  'task.assignParticipant': async (store, ctx, args) => {
    const { taskId, memberId, asDeliverOwner } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!memberId) fail(CODES.GEN_INVALID, 'memberId required');

    const member = await store.get('members', memberId);
    if (!isActiveStaff(member)) fail(CODES.GEN_INVALID, 'member not active staff');

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published');
      const a = await tx.get('activities', t.activityId);
      assertAcceptedOpen(a);

      const active = await tx.find('taskParticipants', { taskId, state: PARTICIPANT_STATE.ACTIVE });
      if (active.some((p) => p.memberId === memberId)) fail(CODES.TASK_BAD_STATE, 'already participant');
      if (active.length >= t.quota) fail(CODES.TASK_BAD_STATE, 'quota full');

      const p = await tx.insert('taskParticipants', {
        taskId,
        memberId,
        roleAtJoin: { department: member.department, roles: member.roles },
        state: PARTICIPANT_STATE.ACTIVE,
        isDeliverOwner: false,
        joinedAt: new Date()
      });

      const t2 = await tx.get('tasks', taskId);
      if (asDeliverOwner || !t2.deliverOwnerId) {
        await tx.update('taskParticipants', p._id, { isDeliverOwner: true });
        await tx.update('tasks', taskId, { deliverOwnerId: memberId });
      }

      await writeNotify(tx, {
        eventId: 'task-assign:' + taskId + ':' + memberId,
        recipients: [memberId],
        type: 'task_assigned',
        summary: { taskId, activityId: t.activityId }
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_assign_participant',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { memberId, asDeliverOwner: !!(asDeliverOwner || !t2.deliverOwnerId) }
      });
    });
    return {};
  },

  /** TASK-009、CL-003/012：人员调整留痕；移出交付责任人须重指派或待补员。 */
  'task.adjustParticipant': async (store, ctx, args) => {
    const { taskId, removeMemberId, addMemberId, newDeliverOwnerId, reason } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!reason) fail(CODES.GEN_INVALID, 'reason required');
    if (!removeMemberId && !addMemberId) fail(CODES.GEN_INVALID, 'no adjustment');

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published');
      const a = await tx.get('activities', t.activityId);
      assertAcceptedOpen(a);

      if (removeMemberId) {
        const actives = await tx.find('taskParticipants', { taskId, state: PARTICIPANT_STATE.ACTIVE });
        const p = actives.find((x) => x.memberId === removeMemberId);
        if (!p) fail(CODES.TASK_BAD_STATE, 'not active participant');
        await tx.update('taskParticipants', p._id, {
          state: PARTICIPANT_STATE.REMOVED,
          isDeliverOwner: false,
          leftAt: new Date()
        });
        // 其待退出申请以「人员调整」结束，不能再审批释放名额（CL-003）。
        await tx.updateWhere(
          'exitRequests',
          { taskId, memberId: removeMemberId, status: EXIT_STATUS.PENDING },
          { status: EXIT_STATUS.ENDED_BY_ADJUST, decidedBy: ctx.memberId, decidedAt: new Date() }
        );
        const cur = await tx.get('tasks', taskId);
        if (cur.deliverOwnerId === removeMemberId) {
          if (newDeliverOwnerId) {
            const np = actives.find((x) => x.memberId === newDeliverOwnerId);
            if (!np) fail(CODES.TASK_BAD_STATE, 'newDeliverOwner not active');
            await tx.update('taskParticipants', np._id, { isDeliverOwner: true });
            await tx.update('tasks', taskId, { deliverOwnerId: newDeliverOwnerId });
          } else {
            await tx.update('tasks', taskId, { deliverOwnerId: null });
          }
        }
      }

      if (addMemberId) {
        const member = await tx.get('members', addMemberId);
        if (!isActiveStaff(member)) fail(CODES.GEN_INVALID, 'member not active staff');
        const actives = await tx.find('taskParticipants', { taskId, state: PARTICIPANT_STATE.ACTIVE });
        if (actives.some((x) => x.memberId === addMemberId)) fail(CODES.TASK_BAD_STATE, 'already participant');
        if (actives.length >= t.quota) fail(CODES.TASK_BAD_STATE, 'quota full');
        const p = await tx.insert('taskParticipants', {
          taskId,
          memberId: addMemberId,
          roleAtJoin: { department: member.department, roles: member.roles },
          state: PARTICIPANT_STATE.ACTIVE,
          isDeliverOwner: false,
          joinedAt: new Date()
        });
        const cur = await tx.get('tasks', taskId);
        if (!cur.deliverOwnerId) {
          await tx.update('taskParticipants', p._id, { isDeliverOwner: true });
          await tx.update('tasks', taskId, { deliverOwnerId: addMemberId });
        }
      }

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_adjust_participant',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        before: { removeMemberId: removeMemberId || null, addMemberId: addMemberId || null },
        after: { removeMemberId: removeMemberId || null, addMemberId: addMemberId || null, newDeliverOwnerId: newDeliverOwnerId || null },
        reason
      });
    });
    return {};
  }
};

module.exports = { actions };