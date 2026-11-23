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
const { participantId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { writeNotify, roleRecipients } = require('./shared/notify');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { judgeAndClose, collectTaskIds, unionIds } = require('./shared/autoClose');
const { buildForTask } = require('./shared/guidanceSnapshot');

/** 任务操作仅允许「已承接、未关闭且未取消」的原活动（CL-002、CL-011）。 */
function assertAcceptedOpen(a) {
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.ACT_NOT_EDITABLE, 'activity closed');
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) fail(CODES.ACT_NOT_ACCEPTED, 'not accepted');
}

/** 待复核期间禁止新的必要范围发布（CL-011）。 */
function assertNoPendingMajorChange(a) {
  if (a.majorChangeStatus === MAJOR_CHANGE.PENDING)
    fail(CODES.TASK_BAD_STATE, 'major change pending');
}

/** 执行人员须为启用且具有影像部干事执行角色的成员（CL-003）。 */
function isActiveStaff(member) {
  return (
    !!member &&
    member.status === MEMBER_STATUS.ACTIVE &&
    (member.roles || []).indexOf(ROLES.IMAGE_STAFF) >= 0
  );
}

function validCategory(c) {
  return Object.values(TASK_CATEGORY).indexOf(c) >= 0;
}
function validDeliverables(list) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.every((d) => Object.values(DELIVERABLES).indexOf(d) >= 0)
  );
}
function validMode(m) {
  return Object.values(TASK_MODE).indexOf(m) >= 0;
}
function validQuota(q) {
  return Number.isInteger(q) && q >= 1;
}

function without(list, value) {
  return (list || []).filter((x) => x !== value);
}

/** 事务内解析当前有效成员：聚合字段优先，历史数据回退到事务外查询并逐个重读。 */
async function resolveActiveMembers(tx, t, activePreview) {
  if (Array.isArray(t.activeParticipantMemberIds)) {
    return t.activeParticipantMemberIds.slice();
  }
  const ids = [];
  for (const p of activePreview) {
    const fresh = await tx.get('taskParticipants', p._id);
    if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE) ids.push(fresh.memberId);
  }
  return ids;
}

/** F12（PM 11-03）：列表按创建时间倒序，最新的在前。 */
function newestFirst(a, b) {
  return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
}

const actions = {
  /** VIEW-001、CL-010：按角色裁剪返回任务列表。 */
  'task.list': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const [
      rawTasks,
      activities,
      members,
      activePartList,
      pendingExitList,
      ownParticipants,
      submissionsList
    ] = await Promise.all([
      store.find('tasks', filter),
      store.find('activities', {}),
      store.find('members', {}),
      store.find('taskParticipants', { state: PARTICIPANT_STATE.ACTIVE }),
      store.find('exitRequests', { status: EXIT_STATUS.PENDING }),
      store.find('taskParticipants', { memberId: ctx.memberId }),
      store.find('submissions', {})
    ]);
    let tasks = rawTasks;
    // F7（PM 11-03）：活动收尾状态（open/closed/cancelled），已取消与已结束同样处理。
    const activityStatus = {};
    activities.forEach((a) => {
      activityStatus[a._id] = a.closeStatus || ACTIVITY_CLOSE.OPEN;
    });
    const ended = (t) => {
      const st = activityStatus[t.activityId];
      return st === ACTIVITY_CLOSE.CANCELLED || st === ACTIVITY_CLOSE.CLOSED;
    };

    const memberNameMap = {};
    members.forEach((m) => {
      memberNameMap[m._id] = m.name || '';
    });
    const activeByTask = {};
    activePartList.forEach((p) => {
      const arr = activeByTask[p.taskId] || (activeByTask[p.taskId] = []);
      if (arr.indexOf(p.memberId) < 0) arr.push(p.memberId);
    });
    const pendingExitByTask = {};
    pendingExitList.forEach((r) => {
      pendingExitByTask[r.taskId] = (pendingExitByTask[r.taskId] || 0) + 1;
    });
    const contribUsersByTask = {};
    const returnedSubByTask = {};
    (submissionsList || []).forEach((s) => {
      if (!s || !s.taskId) return;
      if (!s.submittedById && s.contributorId && s.status !== 'historical') {
        const set = contribUsersByTask[s.taskId] || (contribUsersByTask[s.taskId] = {});
        set[s.contributorId] = true;
      }
      if (s.submittedById && s.status === 'returned') {
        const prev = returnedSubByTask[s.taskId];
        const ver = s.version || 0;
        const prevVer = prev ? prev.version || 0 : -1;
        if (!prev || ver >= prevVer) returnedSubByTask[s.taskId] = s;
      }
    });

    // 干事仅看开放及本人相关任务；行政/负责人看全量（CL-010、VIEW-001）。
    const roles = ctx.roles || [];
    const staffOnly =
      roles.indexOf(ROLES.IMAGE_STAFF) >= 0 &&
      roles.indexOf(ROLES.IMAGE_DIRECTOR) < 0 &&
      roles.indexOf(ROLES.ADMIN_DEPARTMENT) < 0;
    if (staffOnly) {
      const ownTaskIds = {};
      ownParticipants.forEach((p) => {
        ownTaskIds[p.taskId] = true;
      });
      // F7（PM 11-03）：活动已取消/已结束后，未认领的开放任务不再出现；本人参与过的任务（含已退出）仍可见，作为个人历史。
      tasks = tasks.filter(
        (t) =>
          (t.mode === TASK_MODE.OPEN_CLAIM &&
            t.publishStatus === TASK_PUBLISH.PUBLISHED &&
            !ended(t)) ||
          ownTaskIds[t._id]
      );
    }

    const pendingExits = pendingExitList.filter((r) => r.memberId === ctx.memberId);
    const director = roles.indexOf(ROLES.IMAGE_DIRECTOR) >= 0;
    const office = roles.indexOf(ROLES.ADMIN_DEPARTMENT) >= 0;
    const staff = roles.indexOf(ROLES.IMAGE_STAFF) >= 0;
    tasks.sort(newestFirst);
    const cropped = tasks
      .map((t) => {
        const doc = cropDoc(ctx.roles, OBJECTS.TASK, t);
        if (!doc) return null;
        const a = activities.find((item) => item._id === t.activityId);
        const active = ownParticipants.some(
          (p) => p.taskId === t._id && p.state === PARTICIPANT_STATE.ACTIVE
        );
        const open =
          !!a &&
          a.closeStatus === ACTIVITY_CLOSE.OPEN &&
          a.reviewStatus === ACTIVITY_REVIEW.ACCEPTED;
        const published = t.publishStatus === TASK_PUBLISH.PUBLISHED;
        const editable = open && published && t.status !== TASK_EXEC.DONE;
        const owner = active && t.deliverOwnerId === ctx.memberId;
        const activeIds = Array.isArray(t.activeParticipantMemberIds)
          ? t.activeParticipantMemberIds
          : activeByTask[t._id] || [];
        const draftEditable =
          director &&
          open &&
          t.publishStatus === TASK_PUBLISH.DRAFT &&
          a.majorChangeStatus !== MAJOR_CHANGE.PENDING;
        const returnedSub =
          t.status === TASK_EXEC.RETURNED ? returnedSubByTask[t._id] || null : null;
        const latestReturnReason = returnedSub
          ? returnedSub.reviewReason || '老师终审未通过，请结合负责人意见修改后重新提交'
          : '';
        const extra = {
          activityName: a ? a.name : '',
          activityTime: a ? a.time || '' : '',
          activityPlace: a ? a.place || '' : '',
          activityStatus: activityStatus[t.activityId] || ACTIVITY_CLOSE.OPEN,
          // 兼容字段（F7 首版），与 activityStatus === 'cancelled' 等价。
          activityCancelled: activityStatus[t.activityId] === ACTIVITY_CLOSE.CANCELLED,
          activeCount: activeIds.length,
          contributionCount: Object.keys(contribUsersByTask[t._id] || {}).length,
          latestReturnReason,
          deliverOwnerName: t.deliverOwnerId ? memberNameMap[t.deliverOwnerId] || '' : '',
          participantNames: activeIds.map((id) => memberNameMap[id]).filter(Boolean),
          viewer: {
            isParticipant: active,
            isDeliverOwner: owner,
            canClaim:
              staff &&
              editable &&
              t.mode === TASK_MODE.OPEN_CLAIM &&
              !active &&
              activeIds.length < t.quota,
            canAssign: director && editable,
            canRemoveMember: director && editable && activeIds.length > 0,
            canEditDraft: draftEditable,
            canDeleteDraft: draftEditable,
            canAddToScope:
              director &&
              open &&
              !!a.firstPublishedAt &&
              t.publishStatus === TASK_PUBLISH.DRAFT &&
              a.majorChangeStatus !== MAJOR_CHANGE.PENDING,
            canRemoveScope:
              director && open && published && a.majorChangeStatus !== MAJOR_CHANGE.PENDING,
            canRequestExit:
              staff && active && editable && !pendingExits.some((r) => r.taskId === t._id),
            canReviewExit: director,
            canExecute: staff && active && editable,
            canUpdateStatus: staff && owner && editable,
            canFinalSubmit: staff && owner && editable,
            canAppendHistorical: director && !!a && a.closeStatus !== ACTIVITY_CLOSE.OPEN
          }
        };
        if (director || office) {
          extra.activeParticipants = activeIds.map((id) => ({
            memberId: id,
            name: memberNameMap[id] || ''
          }));
        }
        if (director) {
          extra.pendingExitCount = pendingExitByTask[t._id] || 0;
        }
        return { ...doc, ...extra };
      })
      .filter((t) => t != null);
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

    let taskId = null;
    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);

      const task = await tx.insert('tasks', {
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
      taskId = task._id;

      // 活动文档维护必要任务集合，自动关闭在事务内只需 doc 读取（R02）。
      const ids = Array.isArray(a.requiredTaskIds) ? a.requiredTaskIds.slice() : [];
      if (ids.indexOf(taskId) < 0) ids.push(taskId);
      await tx.update('activities', activityId, { requiredTaskIds: ids });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_create',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { activityId, name, category, deliverables, mode: m, quota: q }
      });
    });
    return { taskId };
  },

  /** 编辑尚未发布的草稿任务（仅负责人；已发布任务应走范围变更）。 */
  'task.updateDraft': async (store, ctx, args) => {
    const { taskId, name, category, deliverables, mode, quota } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!name) fail(CODES.GEN_INVALID, 'name required');
    if (!validCategory(category)) fail(CODES.GEN_INVALID, 'invalid category');
    if (!validDeliverables(deliverables)) fail(CODES.GEN_INVALID, 'invalid deliverables');
    const m = mode === undefined ? TASK_MODE.ASSIGNED : mode;
    if (!validMode(m)) fail(CODES.GEN_INVALID, 'invalid mode');
    const q = quota === undefined ? 1 : quota;
    if (!validQuota(q)) fail(CODES.GEN_INVALID, 'invalid quota');

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.DRAFT) {
        fail(CODES.TASK_BAD_STATE, 'only draft task can be updated');
      }
      const a = await tx.get('activities', t.activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);

      const before = {
        name: t.name,
        category: t.category,
        deliverables: t.deliverables,
        mode: t.mode,
        quota: t.quota
      };
      const patch = { name, category, deliverables, mode: m, quota: q };
      await tx.update('tasks', taskId, patch);
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_update_draft',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        before,
        after: patch
      });
    });
    return { taskId };
  },

  /** 删除尚未发布的草稿任务，并从活动 requiredTaskIds 中清理。 */
  'task.deleteDraft': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.DRAFT) {
        fail(CODES.TASK_BAD_STATE, 'only draft task can be deleted');
      }
      const a = await tx.get('activities', t.activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);

      await tx.remove('tasks', taskId);
      if (Array.isArray(a.requiredTaskIds) && a.requiredTaskIds.indexOf(taskId) >= 0) {
        await tx.update('activities', t.activityId, {
          requiredTaskIds: without(a.requiredTaskIds, taskId)
        });
      }
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_delete_draft',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        before: { activityId: t.activityId, name: t.name, publishStatus: t.publishStatus }
      });
    });
    return { deleted: true };
  },

  /** TASK-010、CLOSE-001/004、CL-001：事务内一次性发布完整必要集合，记录 firstPublishedAt。 */
  'task.publishFirstFullSet': async (store, ctx, args) => {
    const { activityId, taskIds } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    if (!Array.isArray(taskIds) || taskIds.length === 0)
      fail(CODES.GEN_INVALID, 'taskIds required');

    // 通知对象需在事务外解析（事务内不支持 where 查询）。
    const staffIds = await roleRecipients(store, [ROLES.IMAGE_STAFF]);

    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);
      if (a.firstPublishedAt) fail(CODES.ACT_BAD_STATE, 'already published');

      const now = new Date();
      // CR004-FR-009：全员通知只列开放认领任务；直接分派任务由分派动作单独通知被分派人。
      const openIds = [];
      const openNames = [];
      // 完整性门槛：任何一项不满足即整体回滚，不部分发布（CLOSE-004）。
      for (const id of taskIds) {
        const t = await tx.get('tasks', id);
        if (!t) fail(CODES.GEN_INVALID, 'task not found: ' + id);
        if (t.activityId !== activityId) fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.DRAFT)
          fail(CODES.TASK_BAD_STATE, 'task not draft: ' + id);
      }
      for (const id of taskIds) {
        const task = await tx.get('tasks', id);
        await tx.update('tasks', id, {
          publishStatus: TASK_PUBLISH.PUBLISHED,
          firstPublishedAt: now
        });
        if (task.mode === TASK_MODE.OPEN_CLAIM) {
          openIds.push(id);
          openNames.push(task.name);
        }
        // CR001-FR-010/013：适用任务在同一发布事务内固定完整指导快照。
        await buildForTask(tx, {
          task,
          activity: a,
          actorId: ctx.memberId,
          publishAction: 'publish_first_full_set'
        });
      }
      await tx.update('activities', activityId, {
        firstPublishedAt: now,
        requiredTaskIds: unionIds(a.requiredTaskIds, taskIds)
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_publish_first_full_set',
        objectType: 'activity',
        objectId: activityId,
        result: 'success',
        after: { taskIds }
      });
      // 有开放认领任务时通知全部有效影像部干事；本批全为直接分派则不写全员通知（CR-004 AC14）。
      if (openIds.length) {
        await writeNotify(tx, {
          eventId: 'task_published:' + activityId,
          recipients: staffIds,
          type: 'task_published',
          summary: {
            activityId,
            activityName: a.name,
            taskIds: openIds,
            taskNames: openNames
          }
        });
      }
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

    // 事务外预取任务 ID，兼容历史活动文档未维护 requiredTaskIds 的数据。
    const taskIds = await collectTaskIds(store, activityId);
    // CR004-FR-009：仅当新增任务中有开放认领任务时才需通知全员，通知对象需在事务外解析。
    // 任务模式创建后不可修改，预读结果与事务内一致；事务内仍以事务读取为准并做防御校验。
    let hasOpenAdd = false;
    for (const id of addIds) {
      const t = await store.get('tasks', id);
      if (t && t.mode === TASK_MODE.OPEN_CLAIM) hasOpenAdd = true;
    }
    const staffIds = hasOpenAdd ? await roleRecipients(store, [ROLES.IMAGE_STAFF]) : [];

    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      assertAcceptedOpen(a);
      assertNoPendingMajorChange(a);

      const now = new Date();
      const openAddIds = [];
      const openAddNames = [];
      for (const id of removeIds) {
        const t = await tx.get('tasks', id);
        if (!t || t.activityId !== activityId)
          fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.PUBLISHED)
          fail(CODES.TASK_BAD_STATE, 'task not published: ' + id);
      }
      for (const id of addIds) {
        const t = await tx.get('tasks', id);
        if (!t || t.activityId !== activityId)
          fail(CODES.GEN_INVALID, 'task not in activity: ' + id);
        if (t.publishStatus !== TASK_PUBLISH.DRAFT)
          fail(CODES.TASK_BAD_STATE, 'task not draft: ' + id);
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
        // CR001-FR-020：范围新增并发布的任务取得自己的新快照，不覆盖其他任务。
        await buildForTask(tx, {
          task: t,
          activity: a,
          actorId: ctx.memberId,
          publishAction: 'change_scope'
        });
        if (t.mode === TASK_MODE.OPEN_CLAIM) {
          openAddIds.push(id);
          openAddNames.push(t.name);
        }
      }
      if (openAddIds.length && !hasOpenAdd) fail(CODES.GEN_CONFLICT, 'task changed, retry');
      if (addIds.length) {
        await tx.update('activities', activityId, {
          requiredTaskIds: unionIds(a.requiredTaskIds, addIds)
        });
      }
      await judgeAndClose(tx, activityId, taskIds, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        source: 'change_scope'
      });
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
      // 范围新增中有开放认领任务时通知全部有效影像部干事，只列开放认领任务（CR-004 AC13）。
      // eventId 仍按本次全部新增任务 ID 构成，保持既有去重键不变。
      if (openAddIds.length) {
        await writeNotify(tx, {
          eventId: 'task_scope_added:' + activityId + ':' + addIds.join(','),
          recipients: staffIds,
          type: 'task_published',
          summary: {
            activityId,
            activityName: a.name,
            taskIds: openAddIds,
            taskNames: openAddNames
          }
        });
      }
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
    const activePreview = await store.find('taskParticipants', {
      taskId,
      state: PARTICIPANT_STATE.ACTIVE
    });

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED)
        fail(CODES.TASK_BAD_STATE, 'task not published');
      if (t.status === TASK_EXEC.DONE) fail(CODES.TASK_BAD_STATE, 'task already done');
      const a = await tx.get('activities', t.activityId);
      assertAcceptedOpen(a);

      const activeIds = await resolveActiveMembers(tx, t, activePreview);
      if (activeIds.indexOf(memberId) >= 0) fail(CODES.TASK_BAD_STATE, 'already participant');
      if (activeIds.length >= t.quota) fail(CODES.TASK_BAD_STATE, 'quota full');

      const pid = participantId(taskId, memberId);
      const prev = await tx.get('taskParticipants', pid);
      const history = prev && Array.isArray(prev.history) ? prev.history.slice() : [];
      if (prev) {
        history.push({
          state: prev.state,
          joinedAt: prev.joinedAt || null,
          leftAt: prev.leftAt || null
        });
      }
      await tx.setDoc('taskParticipants', pid, {
        taskId,
        memberId,
        roleAtJoin: { department: member.department, roles: member.roles },
        state: PARTICIPANT_STATE.ACTIVE,
        isDeliverOwner: false,
        joinedAt: new Date(),
        leftAt: null,
        history
      });

      const isOwner = !!(asDeliverOwner || !t.deliverOwnerId);
      const allTime = (
        Array.isArray(t.allTimeParticipantMemberIds)
          ? t.allTimeParticipantMemberIds.slice()
          : activeIds.slice()
      ).slice();
      if (allTime.indexOf(memberId) < 0) allTime.push(memberId);
      await tx.update('tasks', taskId, {
        activeParticipantMemberIds: activeIds.concat(memberId),
        allTimeParticipantMemberIds: allTime,
        deliverOwnerId: isOwner ? memberId : t.deliverOwnerId
      });
      if (isOwner) {
        // R17：更换责任人时清除旧参与记录的责任人标记，任务只应指向一个责任人。
        const cleared = {};
        for (const mid of activeIds) {
          const oldId = participantId(taskId, mid);
          const old = await tx.get('taskParticipants', oldId);
          if (old && old.isDeliverOwner)
            await tx.update('taskParticipants', oldId, { isDeliverOwner: false });
          cleared[oldId] = true;
        }
        for (const p of activePreview) {
          if (p.memberId === memberId || cleared[p._id]) continue;
          const fresh = await tx.get('taskParticipants', p._id);
          if (fresh && fresh.isDeliverOwner) {
            await tx.update('taskParticipants', p._id, { isDeliverOwner: false });
          }
        }
        await tx.update('taskParticipants', pid, { isDeliverOwner: true });
      }

      await writeNotify(tx, {
        eventId: 'task-assign:' + taskId + ':' + memberId + ':' + history.length,
        recipients: [memberId],
        type: 'task_assigned',
        summary: { taskId, taskName: t.name, activityId: t.activityId }
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_assign_participant',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { memberId, asDeliverOwner: isOwner }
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

    // 事务外查询：当前参与者、拟移出者参与记录、待批退出申请。
    const activePreview = await store.find('taskParticipants', {
      taskId,
      state: PARTICIPANT_STATE.ACTIVE
    });
    const removePreview = removeMemberId
      ? (await store.get('taskParticipants', participantId(taskId, removeMemberId))) ||
        (await store.findOne('taskParticipants', {
          taskId,
          memberId: removeMemberId,
          state: PARTICIPANT_STATE.ACTIVE
        }))
      : null;
    const pendingExitPreview = removeMemberId
      ? await store.find('exitRequests', {
          taskId,
          memberId: removeMemberId,
          status: EXIT_STATUS.PENDING
        })
      : [];

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED)
        fail(CODES.TASK_BAD_STATE, 'task not published');
      // R17：已完成任务的人员名单属完成历史，不能再调整。
      if (t.status === TASK_EXEC.DONE) fail(CODES.TASK_BAD_STATE, 'task already done');
      const a = await tx.get('activities', t.activityId);
      assertAcceptedOpen(a);

      let activeIds = await resolveActiveMembers(tx, t, activePreview);
      let pendingIds = Array.isArray(t.pendingExitRequestIds)
        ? t.pendingExitRequestIds.slice()
        : [];
      const now = new Date();

      if (removeMemberId) {
        let p = null;
        if (removePreview) {
          const fresh = await tx.get('taskParticipants', removePreview._id);
          if (
            fresh &&
            fresh.state === PARTICIPANT_STATE.ACTIVE &&
            fresh.memberId === removeMemberId
          )
            p = fresh;
        }
        if (!p) fail(CODES.TASK_BAD_STATE, 'not active participant');
        await tx.update('taskParticipants', p._id, {
          state: PARTICIPANT_STATE.REMOVED,
          isDeliverOwner: false,
          leftAt: now
        });
        activeIds = without(activeIds, removeMemberId);
        // 其待退出申请以「人员调整」结束，不能再审批释放名额（CL-003）。
        for (const r of pendingExitPreview) {
          const fresh = await tx.get('exitRequests', r._id);
          if (fresh && fresh.status === EXIT_STATUS.PENDING && fresh.memberId === removeMemberId) {
            await tx.update('exitRequests', r._id, {
              status: EXIT_STATUS.ENDED_BY_ADJUST,
              decidedBy: ctx.memberId,
              decidedAt: now
            });
            pendingIds = without(pendingIds, r._id);
          }
        }
      }

      if (addMemberId) {
        const member = await tx.get('members', addMemberId);
        if (!isActiveStaff(member)) fail(CODES.GEN_INVALID, 'member not active staff');
        if (activeIds.indexOf(addMemberId) >= 0) fail(CODES.TASK_BAD_STATE, 'already participant');
        if (activeIds.length >= t.quota) fail(CODES.TASK_BAD_STATE, 'quota full');
        const pid = participantId(taskId, addMemberId);
        const prev = await tx.get('taskParticipants', pid);
        const history = prev && Array.isArray(prev.history) ? prev.history.slice() : [];
        if (prev) {
          history.push({
            state: prev.state,
            joinedAt: prev.joinedAt || null,
            leftAt: prev.leftAt || null
          });
        }
        await tx.setDoc('taskParticipants', pid, {
          taskId,
          memberId: addMemberId,
          roleAtJoin: { department: member.department, roles: member.roles },
          state: PARTICIPANT_STATE.ACTIVE,
          isDeliverOwner: false,
          joinedAt: now,
          leftAt: null,
          history
        });
        activeIds = activeIds.concat(addMemberId);
      }

      const curOwner = t.deliverOwnerId;
      const ownerRemoved = removeMemberId && curOwner === removeMemberId;
      let nextOwner = ownerRemoved ? null : curOwner;
      if (ownerRemoved && newDeliverOwnerId) {
        if (activeIds.indexOf(newDeliverOwnerId) < 0)
          fail(CODES.TASK_BAD_STATE, 'newDeliverOwner not active');
        nextOwner = newDeliverOwnerId;
        const npid = participantId(taskId, newDeliverOwnerId);
        const np = await tx.get('taskParticipants', npid);
        if (np) await tx.update('taskParticipants', npid, { isDeliverOwner: true });
      } else if (!nextOwner && activeIds.length) {
        // 责任人空缺时由新加入者顺位承担（仅 add 场景）。
        if (addMemberId && activeIds.indexOf(addMemberId) >= 0) {
          nextOwner = addMemberId;
          await tx.update('taskParticipants', participantId(taskId, addMemberId), {
            isDeliverOwner: true
          });
        }
      }

      const allTime = Array.isArray(t.allTimeParticipantMemberIds)
        ? t.allTimeParticipantMemberIds.slice()
        : activePreview.map((p) => p.memberId);
      if (addMemberId && allTime.indexOf(addMemberId) < 0) allTime.push(addMemberId);

      await tx.update('tasks', taskId, {
        activeParticipantMemberIds: activeIds,
        allTimeParticipantMemberIds: allTime,
        pendingExitRequestIds: pendingIds,
        deliverOwnerId: nextOwner
      });

      const adjustmentSeq = (t.adjustmentSeq || 0) + 1;
      await tx.update('tasks', taskId, { adjustmentSeq });
      await writeNotify(tx, {
        eventId: 'task-adjust:' + taskId + ':' + adjustmentSeq,
        recipients: [removeMemberId, addMemberId, newDeliverOwnerId].filter(Boolean),
        type: 'task_adjusted',
        summary: { taskId, taskName: t.name, reason }
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'task_adjust_participant',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        before: { removeMemberId: removeMemberId || null, addMemberId: addMemberId || null },
        after: {
          removeMemberId: removeMemberId || null,
          addMemberId: addMemberId || null,
          newDeliverOwnerId: newDeliverOwnerId || null
        },
        reason
      });
    });
    return {};
  }
};

module.exports = { actions };
