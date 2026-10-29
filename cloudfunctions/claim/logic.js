/**
 * claim 云函数业务逻辑：自主认领、退出申请与审批。
 * 关联：TASK-005~008、CL-003/006/017、NFR-003、SC-003/004。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  TASK_PUBLISH,
  TASK_MODE,
  PARTICIPANT_STATE,
  EXIT_STATUS,
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  MEMBER_STATUS,
  ROLES
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');

function isActiveStaff(member) {
  return !!member && member.status === MEMBER_STATUS.ACTIVE && (member.roles || []).indexOf(ROLES.IMAGE_STAFF) >= 0;
}

/** 认领/退出仅在「已承接、未关闭且未取消」的活动下有效（CL-017）。 */
async function assertClaimableActivity(store, activityId) {
  const a = await store.get('activities', activityId);
  if (!a) fail(CODES.GEN_INVALID, 'activity not found');
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.TASK_BAD_STATE, 'activity closed');
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) fail(CODES.TASK_BAD_STATE, 'activity not accepted');
}

const actions = {
  /** TASK-005/006、CL-017、NFR-003：先到先得，事务内受理，生效时重验资格/状态/名额。 */
  'claim.claimTask': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    const memberId = ctx.memberId;

    let participantId = null;
    await store.runTransaction(async (tx) => {
      const member = await tx.get('members', memberId);
      if (!isActiveStaff(member)) fail(CODES.GEN_INVALID, 'member not active staff');
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published');
      if (t.mode !== TASK_MODE.OPEN_CLAIM) fail(CODES.TASK_NOT_OPEN, 'task not open for claim');
      await assertClaimableActivity(tx, t.activityId);

      const active = await tx.find('taskParticipants', { taskId, state: PARTICIPANT_STATE.ACTIVE });
      if (active.some((p) => p.memberId === memberId)) fail(CODES.CLAIM_DUP, 'already claimed');
      if (active.length >= t.quota) fail(CODES.CLAIM_NO_QUOTA, 'no quota');

      const p = await tx.insert('taskParticipants', {
        taskId,
        memberId,
        roleAtJoin: { department: member.department, roles: member.roles },
        state: PARTICIPANT_STATE.ACTIVE,
        isDeliverOwner: false,
        joinedAt: new Date()
      });
      participantId = p._id;

      // 任务尚无交付责任人时，首个认领成功者成为交付责任人（CL-005）。
      const t2 = await tx.get('tasks', taskId);
      if (!t2.deliverOwnerId) {
        await tx.update('taskParticipants', p._id, { isDeliverOwner: true });
        await tx.update('tasks', taskId, { deliverOwnerId: memberId });
      }

      await writeNotify(tx, {
        eventId: 'claim:' + taskId + ':' + memberId,
        recipients: [memberId],
        type: 'task_claimed',
        summary: { taskId, activityId: t.activityId }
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
    return { participantId };
  },

  /** TASK-007、CL-003：申请退出，待批占位，同一任务同一成员至多一件待批。 */
  'claim.requestExit': async (store, ctx, args) => {
    const { taskId, reason } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!reason) fail(CODES.GEN_INVALID, 'reason required');
    const memberId = ctx.memberId;

    let exitRequestId = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published');
      const p = await tx.findOne('taskParticipants', { taskId, memberId, state: PARTICIPANT_STATE.ACTIVE });
      if (!p) fail(CODES.TASK_BAD_STATE, 'not active participant');

      const pending = await tx.find('exitRequests', { taskId, memberId, status: EXIT_STATUS.PENDING });
      if (pending.length) fail(CODES.CLAIM_ALREADY_PENDING, 'already pending');

      const r = await tx.insert('exitRequests', {
        taskId,
        memberId,
        status: EXIT_STATUS.PENDING,
        reason,
        decidedBy: null,
        decidedAt: null
      });
      exitRequestId = r._id;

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
    return { exitRequestId };
  },

  /** TASK-008、CL-003/006：批准仅释放一次名额，拒绝保留占位，已结束申请不可再审批。 */
  'claim.reviewExit': async (store, ctx, args) => {
    const { exitRequestId, decision, reason } = args || {};
    if (!exitRequestId) fail(CODES.GEN_INVALID, 'exitRequestId required');
    if (decision !== EXIT_STATUS.APPROVED && decision !== EXIT_STATUS.REJECTED) {
      fail(CODES.GEN_INVALID, 'invalid decision');
    }
    if (decision === EXIT_STATUS.REJECTED && !reason) fail(CODES.GEN_INVALID, 'reason required');

    await store.runTransaction(async (tx) => {
      const req = await tx.get('exitRequests', exitRequestId);
      if (!req) fail(CODES.GEN_INVALID, 'exit request not found');
      if (req.status !== EXIT_STATUS.PENDING) fail(CODES.CLAIM_ENDED, 'exit request ended');
      const now = new Date();

      if (decision === EXIT_STATUS.APPROVED) {
        await tx.update('exitRequests', exitRequestId, {
          status: EXIT_STATUS.APPROVED,
          decidedBy: ctx.memberId,
          decidedAt: now
        });
        // 释放名额：仅当前 active 占位者转为 approved_exited；同名额只释放一次。
        const p = await tx.findOne('taskParticipants', {
          taskId: req.taskId,
          memberId: req.memberId,
          state: PARTICIPANT_STATE.ACTIVE
        });
        if (p) {
          await tx.update('taskParticipants', p._id, {
            state: PARTICIPANT_STATE.EXITED_APPROVED,
            isDeliverOwner: false,
            leftAt: now
          });
        }
        // 若退出者为交付责任人，清空待补员（由负责人后续补员，CL-003）。
        const t = await tx.get('tasks', req.taskId);
        if (t && t.deliverOwnerId === req.memberId) {
          await tx.update('tasks', req.taskId, { deliverOwnerId: null });
        }
      } else {
        await tx.update('exitRequests', exitRequestId, {
          status: EXIT_STATUS.REJECTED,
          reason,
          decidedBy: ctx.memberId,
          decidedAt: now
        });
      }

      await writeNotify(tx, {
        eventId: 'exit-review:' + exitRequestId,
        recipients: [req.memberId],
        type: 'exit_reviewed',
        summary: { taskId: req.taskId, decision }
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'exit_review',
        objectType: 'exitRequest',
        objectId: exitRequestId,
        result: 'success',
        after: { decision },
        reason: reason || null
      });
    });
    return {};
  }
};

module.exports = { actions };