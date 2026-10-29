/**
 * delivery 云函数业务逻辑：进度反馈、个人贡献、交付责任人最终提交与分级审核。
 * 关联：DEL-001~007、CL-005/013/014、NFR-004。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  TASK_PUBLISH,
  TASK_EXEC,
  PARTICIPANT_STATE,
  DELIVERABLES,
  SUBMISSION_STATUS,
  TEACHER_CONCLUSION,
  ACTIVITY_CLOSE
} = require('./shared/constants');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');
const { judgeAndClose } = require('./shared/autoClose');

/** 任务是否含剪辑成片：决定审核链是否需要老师终审（CL-014）。 */
function hasEditedVideo(task) {
  return Array.isArray(task.deliverables) && task.deliverables.indexOf(DELIVERABLES.EDITED_VIDEO) >= 0;
}

/** 唯一可被负责人审核的是「最终提交」版本（submittedById 为交付责任人）。 */
function isFinalSubmission(sub) {
  return !!sub && !!sub.submittedById;
}

const actions = {
  /** DEL-001、CL-005：成员反馈进度/异常；交付责任人维护任务级执行状态。 */
  'delivery.reportProgress': async (store, ctx, args) => {
    const { taskId, status, anomaly } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!status && !anomaly) fail(CODES.GEN_INVALID, 'status or anomaly required');
    const memberId = ctx.memberId;

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      const p = await tx.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      });
      if (!p) fail(CODES.TASK_BAD_STATE, 'not active participant');

      if (status) {
        if (t.deliverOwnerId !== memberId) fail(CODES.DEL_NO_OWNER, 'not deliver owner');
        const allowed = [TASK_EXEC.PENDING_EXEC, TASK_EXEC.EXECUTING];
        if (allowed.indexOf(status) < 0) fail(CODES.GEN_INVALID, 'invalid status');
        await tx.update('tasks', taskId, { status });
      }
      if (anomaly) {
        await writeNotify(tx, {
          eventId: 'anomaly:' + taskId + ':' + memberId,
          recipients: [t.deliverOwnerId],
          type: 'progress_anomaly',
          summary: { taskId, memberId, anomaly }
        });
      }

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'progress_report',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { status: status || null, anomaly: anomaly || null }
      });
    });
    return {};
  },

  /** DEL-002、CL-005：成员提交个人贡献留痕，不进入任务级审核。 */
  'delivery.submitContribution': async (store, ctx, args) => {
    const { taskId, content } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (content == null) fail(CODES.GEN_INVALID, 'content required');
    const memberId = ctx.memberId;

    let out = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      const p = await tx.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      });
      if (!p) fail(CODES.DEL_BAD_STATE, 'not active participant');

      const subs = await tx.find('submissions', { taskId });
      const version = subs.length + 1;
      const s = await tx.insert('submissions', {
        taskId,
        version,
        contributorId: memberId,
        submittedById: null,
        content,
        status: SUBMISSION_STATUS.PENDING_REVIEW,
        parentVersionId: null
      });
      out = { submissionId: s._id, version };

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'contribution_submit',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { version, content }
      });
    });
    return out;
  },

  /** DEL-002、CL-005：仅当前交付责任人代表整项任务最终提交，进入适用审核链。 */
  'delivery.finalSubmit': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    const memberId = ctx.memberId;

    let out = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.TASK_BAD_STATE, 'task not published');
      // 取消/关闭后正式提交不再生效（US07-AC04、CL-006）。
      const act = await tx.get('activities', t.activityId);
      if (!act) fail(CODES.GEN_INVALID, 'activity not found');
      if (act.closeStatus === ACTIVITY_CLOSE.CLOSED || act.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
        fail(CODES.DEL_BAD_STATE, 'activity closed');
      }
      if (!t.deliverOwnerId) fail(CODES.DEL_NO_OWNER, 'no deliver owner');
      if (t.deliverOwnerId !== memberId) fail(CODES.DEL_NO_OWNER, 'not deliver owner');

      const owner = await tx.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      });
      if (!owner) fail(CODES.DEL_NO_OWNER, 'owner not active participant');

      const subs = await tx.find('submissions', { taskId });
      const version = subs.length + 1;
      const finals = subs.filter(isFinalSubmission);
      const parentVersionId = finals.length ? finals[finals.length - 1]._id : null;

      const subStatus = hasEditedVideo(t)
        ? SUBMISSION_STATUS.DIRECTOR_REVIEW
        : SUBMISSION_STATUS.PENDING_REVIEW;
      const taskStatus = hasEditedVideo(t) ? TASK_EXEC.DIRECTOR_REVIEW : TASK_EXEC.PENDING_REVIEW;

      const s = await tx.insert('submissions', {
        taskId,
        version,
        contributorId: null,
        submittedById: memberId,
        content: null,
        status: subStatus,
        parentVersionId
      });
      await tx.update('tasks', taskId, { status: taskStatus });
      out = { submissionId: s._id, version };

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'task_final_submit',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { version, parentVersionId }
      });
    });
    return out;
  },

  /** DEL-003/004/006、CL-013/014：普通素材负责人确认完成；成片负责人初审转待老师终审；禁自审。 */
  'delivery.reviewDeliverable': async (store, ctx, args) => {
    const { submissionId, result, reason } = args || {};
    if (!submissionId) fail(CODES.GEN_INVALID, 'submissionId required');
    if (result !== 'approve' && result !== 'reject') fail(CODES.GEN_INVALID, 'invalid result');
    if (result === 'reject' && !reason) fail(CODES.GEN_INVALID, 'reason required for reject');
    const memberId = ctx.memberId;

    await store.runTransaction(async (tx) => {
      const s = await tx.get('submissions', submissionId);
      if (!s) fail(CODES.GEN_INVALID, 'submission not found');
      if (!isFinalSubmission(s)) fail(CODES.DEL_BAD_STATE, 'not a final submission');
      if (s.status !== SUBMISSION_STATUS.PENDING_REVIEW && s.status !== SUBMISSION_STATUS.DIRECTOR_REVIEW) {
        fail(CODES.DEL_BAD_STATE, 'submission not reviewable');
      }
      const t = await tx.get('tasks', s.taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');

      // 曾参与任务者不得审核该任务成果（CL-013）。
      const participants = await tx.find('taskParticipants', { taskId: t._id });
      if (participants.some((p) => p.memberId === memberId)) fail(CODES.DEL_SELF_REVIEW, 'self review forbidden');

      const now = new Date();
      if (result === 'reject') {
        await tx.update('submissions', submissionId, {
          status: SUBMISSION_STATUS.RETURNED,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'reject',
          reviewReason: reason
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.RETURNED });
      } else if (s.status === SUBMISSION_STATUS.PENDING_REVIEW) {
        // 普通素材：负责人确认即完成整项任务（DEL-003）。
        await tx.update('submissions', submissionId, {
          status: SUBMISSION_STATUS.DONE,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'approve',
          reviewReason: reason || null
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.DONE });
        await judgeAndClose(tx, t.activityId);
      } else {
        // 成片初审：转待老师终审，不计完成（DEL-004）。
        await tx.update('submissions', submissionId, {
          status: SUBMISSION_STATUS.TEACHER_REVIEW_PENDING,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'approve',
          reviewReason: null
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.TEACHER_REVIEW_PENDING });
      }

      await writeNotify(tx, {
        eventId: 'deliverable-review:' + submissionId,
        recipients: [s.submittedById],
        type: 'deliverable_reviewed',
        summary: { taskId: t._id, result }
      });
      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: result === 'reject' ? 'deliverable_returned' : 'deliverable_review',
        objectType: 'submission',
        objectId: submissionId,
        result: 'success',
        after: { result },
        reason: reason || null
      });
    });
    return {};
  },

  /** DEL-004/005、CL-014：老师线下终审登记，缺必填不完成；通过完成、不通过退回重审。 */
  'delivery.registerTeacherReview': async (store, ctx, args) => {
    const { submissionId, teacherName, actualReviewAt, conclusion, basis } = args || {};
    if (!submissionId) fail(CODES.GEN_INVALID, 'submissionId required');
    if (!teacherName || !actualReviewAt || !conclusion || !basis) {
      fail(CODES.DEL_MISSING_FIELD, 'missing teacher review field');
    }
    if (conclusion !== TEACHER_CONCLUSION.PASSED && conclusion !== TEACHER_CONCLUSION.FAILED) {
      fail(CODES.GEN_INVALID, 'invalid conclusion');
    }
    const memberId = ctx.memberId;

    await store.runTransaction(async (tx) => {
      const s = await tx.get('submissions', submissionId);
      if (!s) fail(CODES.GEN_INVALID, 'submission not found');
      if (s.status !== SUBMISSION_STATUS.TEACHER_REVIEW_PENDING) {
        fail(CODES.DEL_BAD_STATE, 'not pending teacher review');
      }
      const t = await tx.get('tasks', s.taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');

      const now = new Date();
      await tx.insert('teacherReviews', {
        submissionId,
        teacherName,
        actualReviewAt: new Date(actualReviewAt),
        conclusion,
        basis,
        recordedBy: memberId,
        recordedAt: now
      });

      const passed = conclusion === TEACHER_CONCLUSION.PASSED;
      await tx.update('submissions', submissionId, {
        status: passed ? SUBMISSION_STATUS.DONE : SUBMISSION_STATUS.RETURNED
      });
      await tx.update('tasks', t._id, { status: passed ? TASK_EXEC.DONE : TASK_EXEC.RETURNED });
      if (passed) {
        await judgeAndClose(tx, t.activityId);
      }

      await writeNotify(tx, {
        eventId: 'teacher-review:' + submissionId,
        recipients: [s.submittedById],
        type: 'teacher_reviewed',
        summary: { taskId: t._id, conclusion }
      });
      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'teacher_review_register',
        objectType: 'submission',
        objectId: submissionId,
        result: 'success',
        after: { teacherName, conclusion }
      });
    });
    return {};
  }
};

module.exports = { actions };