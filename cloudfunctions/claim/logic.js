/**
 * claim 云函数业务逻辑：自主认领、退出申请与审批。
 * 关联：TASK-005~008、CL-003/006/017、NFR-003、SC-003/004。
 *
 * R02：云开发事务只支持 doc 级操作。查询一律在事务外完成，事务内按 ID 重读并重验；
 * 名额与重复认领依赖任务文档上的 activeParticipantMemberIds 聚合字段 + 确定性参与文档 ID。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  TASK_PUBLISH,
  TASK_MODE,
  TASK_EXEC,
  PARTICIPANT_STATE,
  EXIT_STATUS,
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MEMBER_STATUS,
  ROLES
} = require('./shared/constants');
const { participantId, exitRequestId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { writeNotify, roleRecipients } = require('./shared/notify');
const { OBJECTS, cropDoc } = require('./shared/permission');

function isActiveStaff(member) {
  return (
    !!member &&
    member.status === MEMBER_STATUS.ACTIVE &&
    (member.roles || []).indexOf(ROLES.IMAGE_STAFF) >= 0
  );
}

/** 认领/退出仅在「已承接、未关闭且未取消」的活动下有效（CL-017）。 */
async function assertClaimableActivity(store, activityId) {
  const a = await store.get('activities', activityId);
  if (!a) fail(CODES.GEN_INVALID, 'activity not found');
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.TASK_BAD_STATE, 'activity closed');
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED)
    fail(CODES.TASK_BAD_STATE, 'activity not accepted');
}

function without(list, value) {
  return (list || []).filter((x) => x !== value);
}

const actions = {
  /** R10：退出申请查询，供负责人从列表选择审批，不再要求手工输入内部 ID。 */
  'claim.listExitRequests': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const [items, tasks, members] = await Promise.all([
      store.find('exitRequests', filter),
      store.find('tasks', {}),
      store.find('members', {})
    ]);
    const taskMap = {};
    tasks.forEach((t) => {
      taskMap[t._id] = t;
    });
    const memberMap = {};
    members.forEach((m) => {
      memberMap[m._id] = m.name || '';
    });
    const out = items
      .map((r) => cropDoc(ctx.roles, OBJECTS.EXIT_REQUEST, r))
      .filter((r) => r != null)
      .map((r) => ({
        ...r,
        taskName: taskMap[r.taskId] ? taskMap[r.taskId].name : null,
        memberName: memberMap[r.memberId] || ''
      }));
    out.sort((a, b) => {
      const pa = a.status === 'pending' ? 0 : 1;
      const pb = b.status === 'pending' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (new Date(b.createdAt).getTime() || 0) - (new Date(a.createdAt).getTime() || 0);
    });
    return { exitRequests: out };
  },

  /** TASK-005/006、CL-017、NFR-003：先到先得，事务内受理，生效时重验资格/状态/名额。 */
  'claim.claimTask': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    const memberId = ctx.memberId;
    const pid = participantId(taskId, memberId);
    const directors = await roleRecipients(store, [ROLES.IMAGE_DIRECTOR]);

    // 事务外查询：兼容历史随机 ID 参与记录；事务内按 ID 重读。
    const activePreview = await store.find('taskParticipants', {
      taskId,
      state: PARTICIPANT_STATE.ACTIVE
    });

    let participantIdOut = null;
    await store.runTransaction(async (tx) => {
      const member = await tx.get('members', memberId);
      if (!isActiveStaff(member)) fail(CODES.GEN_INVALID, 'member not active staff');
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED)
        fail(CODES.TASK_BAD_STATE, 'task not published');
      if (t.mode !== TASK_MODE.OPEN_CLAIM) fail(CODES.TASK_NOT_OPEN, 'task not open for claim');
      if (t.status === TASK_EXEC.DONE) fail(CODES.TASK_BAD_STATE, 'task already done');
      await assertClaimableActivity(tx, t.activityId);

      // 当前有效占位：聚合字段优先；历史种子数据回退到事务外查询并逐个重读。
      let activeIds;
      if (Array.isArray(t.activeParticipantMemberIds)) {
        activeIds = t.activeParticipantMemberIds.slice();
      } else {
        activeIds = [];
        for (const p of activePreview) {
          const fresh = await tx.get('taskParticipants', p._id);
          if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE) activeIds.push(fresh.memberId);
        }
      }
      if (activeIds.indexOf(memberId) >= 0) fail(CODES.CLAIM_DUP, 'already claimed');
      if (activeIds.length >= t.quota) fail(CODES.CLAIM_NO_QUOTA, 'no quota');

      const prev = await tx.get('taskParticipants', pid);
      const history = prev && Array.isArray(prev.history) ? prev.history.slice() : [];
      if (prev) {
        history.push({
          state: prev.state,
          joinedAt: prev.joinedAt || null,
          leftAt: prev.leftAt || null
        });
      }

      const now = new Date();
      const p = await tx.setDoc('taskParticipants', pid, {
        taskId,
        memberId,
        roleAtJoin: { department: member.department, roles: member.roles },
        state: PARTICIPANT_STATE.ACTIVE,
        isDeliverOwner: false,
        joinedAt: now,
        leftAt: null,
        history
      });
      participantIdOut = p._id;

      // 任务文档作为名额/责任人的唯一互斥点（并发认领由事务写冲突串行化）。
      const isFirst = !t.deliverOwnerId;
      const allTime = Array.isArray(t.allTimeParticipantMemberIds)
        ? t.allTimeParticipantMemberIds.slice()
        : activeIds.slice();
      if (allTime.indexOf(memberId) < 0) allTime.push(memberId);
      const patch = {
        activeParticipantMemberIds: activeIds.concat(memberId),
        allTimeParticipantMemberIds: allTime,
        deliverOwnerId: t.deliverOwnerId || memberId
      };
      await tx.update('tasks', taskId, patch);
      if (isFirst) await tx.update('taskParticipants', pid, { isDeliverOwner: true });

      await writeNotify(tx, {
        eventId: 'claim:' + taskId + ':' + memberId + ':' + history.length,
        recipients: [memberId].concat(directors),
        type: 'task_claimed',
        summary: { taskId, taskName: t.name, memberName: member.name, activityId: t.activityId }
      });
      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'claim_task',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { memberId }
      });
    });
    return { participantId: participantIdOut };
  },

  /** TASK-007、CL-003：申请退出，待批占位，同一任务同一成员至多一件待批。 */
  'claim.requestExit': async (store, ctx, args) => {
    const { taskId, reason } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!reason) fail(CODES.GEN_INVALID, 'reason required');
    const memberId = ctx.memberId;
    const directors = await roleRecipients(store, [ROLES.IMAGE_DIRECTOR]);

    // 事务外查询：参与者与待批申请（事务内按 ID 重读）。
    const participantPreview =
      (await store.get('taskParticipants', participantId(taskId, memberId))) ||
      (await store.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));
    const pendingPreview = await store.find('exitRequests', {
      taskId,
      memberId,
      status: EXIT_STATUS.PENDING
    });

    let exitRequestIdOut = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED)
        fail(CODES.TASK_BAD_STATE, 'task not published');
      await assertClaimableActivity(tx, t.activityId);

      let p = null;
      if (participantPreview) {
        const fresh = await tx.get('taskParticipants', participantPreview._id);
        if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE && fresh.memberId === memberId)
          p = fresh;
      }
      if (!p) fail(CODES.TASK_BAD_STATE, 'not active participant');

      for (const r of pendingPreview) {
        const fresh = await tx.get('exitRequests', r._id);
        if (fresh && fresh.status === EXIT_STATUS.PENDING && fresh.memberId === memberId) {
          fail(CODES.CLAIM_ALREADY_PENDING, 'already pending');
        }
      }
      const pendingIds = Array.isArray(t.pendingExitRequestIds)
        ? t.pendingExitRequestIds.slice()
        : [];
      for (const rid of pendingIds) {
        const fresh = await tx.get('exitRequests', rid);
        if (fresh && fresh.status === EXIT_STATUS.PENDING && fresh.memberId === memberId) {
          fail(CODES.CLAIM_ALREADY_PENDING, 'already pending');
        }
      }

      const seq = (typeof t.exitRequestSeq === 'number' ? t.exitRequestSeq : 0) + 1;
      const rid = exitRequestId(taskId, memberId, seq);
      await tx.setDoc('exitRequests', rid, {
        taskId,
        memberId,
        participantId: p._id,
        status: EXIT_STATUS.PENDING,
        reason,
        decidedBy: null,
        decidedAt: null
      });
      exitRequestIdOut = rid;

      await tx.update('tasks', taskId, {
        exitRequestSeq: seq,
        pendingExitRequestIds: pendingIds.concat(rid)
      });
      await writeNotify(tx, {
        eventId: 'exit-request:' + rid,
        recipients: directors,
        type: 'exit_requested',
        summary: { taskId, taskName: t.name, memberId, reason }
      });

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'exit_request',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { reason }
      });
    });
    return { exitRequestId: exitRequestIdOut };
  },

  /** TASK-008、CL-003/006：批准仅释放一次名额，拒绝保留占位，已结束申请不可再审批。 */
  'claim.reviewExit': async (store, ctx, args) => {
    const { exitRequestId: reqId, decision, reason } = args || {};
    if (!reqId) fail(CODES.GEN_INVALID, 'exitRequestId required');
    if (decision !== EXIT_STATUS.APPROVED && decision !== EXIT_STATUS.REJECTED) {
      fail(CODES.GEN_INVALID, 'invalid decision');
    }
    if (decision === EXIT_STATUS.REJECTED && !reason) fail(CODES.GEN_INVALID, 'reason required');

    // 事务外读取申请，用于定位参与记录（兼容历史记录未带 participantId）。
    const reqPreview = await store.get('exitRequests', reqId);
    if (!reqPreview) fail(CODES.GEN_INVALID, 'exit request not found');
    const participantPreview =
      (reqPreview.participantId &&
        (await store.get('taskParticipants', reqPreview.participantId))) ||
      (await store.findOne('taskParticipants', {
        taskId: reqPreview.taskId,
        memberId: reqPreview.memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));

    await store.runTransaction(async (tx) => {
      const req = await tx.get('exitRequests', reqId);
      if (!req) fail(CODES.GEN_INVALID, 'exit request not found');
      if (req.status !== EXIT_STATUS.PENDING) fail(CODES.CLAIM_ENDED, 'exit request ended');
      const now = new Date();

      if (decision === EXIT_STATUS.APPROVED) {
        await tx.update('exitRequests', reqId, {
          status: EXIT_STATUS.APPROVED,
          decidedBy: ctx.memberId,
          decidedAt: now
        });
        // 释放名额：仅当前 active 占位者转为 approved_exited；同名额只释放一次。
        if (participantPreview) {
          const fresh = await tx.get('taskParticipants', participantPreview._id);
          if (
            fresh &&
            fresh.state === PARTICIPANT_STATE.ACTIVE &&
            fresh.memberId === req.memberId
          ) {
            await tx.update('taskParticipants', participantPreview._id, {
              state: PARTICIPANT_STATE.EXITED_APPROVED,
              isDeliverOwner: false,
              leftAt: now
            });
          }
        }
        const t = await tx.get('tasks', req.taskId);
        if (t) {
          const patch = {};
          if (Array.isArray(t.activeParticipantMemberIds)) {
            patch.activeParticipantMemberIds = without(t.activeParticipantMemberIds, req.memberId);
          }
          if (Array.isArray(t.pendingExitRequestIds)) {
            patch.pendingExitRequestIds = without(t.pendingExitRequestIds, reqId);
          }
          if (t.deliverOwnerId === req.memberId) patch.deliverOwnerId = null;
          if (Object.keys(patch).length) await tx.update('tasks', req.taskId, patch);
        }
      } else {
        await tx.update('exitRequests', reqId, {
          status: EXIT_STATUS.REJECTED,
          reason,
          decidedBy: ctx.memberId,
          decidedAt: now
        });
        const t = await tx.get('tasks', req.taskId);
        if (t && Array.isArray(t.pendingExitRequestIds)) {
          await tx.update('tasks', req.taskId, {
            pendingExitRequestIds: without(t.pendingExitRequestIds, reqId)
          });
        }
      }

      await writeNotify(tx, {
        eventId: 'exit-review:' + reqId,
        recipients: [req.memberId],
        type: 'exit_reviewed',
        summary: { taskId: req.taskId, decision }
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'exit_review',
        objectType: 'exitRequest',
        objectId: reqId,
        result: 'success',
        after: { decision },
        reason: reason || null
      });
    });
    return {};
  }
};

module.exports = { actions };
