/**
 * delivery 云函数业务逻辑：进度反馈、个人贡献、交付责任人最终提交与分级审核。
 * 关联：DEL-001~007、CL-005/013/014、NFR-004、R02/R07/R08/R10。
 *
 * R02：事务只做 doc 级操作；查询在事务外完成，事务内按 ID 重读并重验。
 * R07：任务文档维护 submissionSeq/currentFinalSubmissionId/finalSubmissionIds，旧版本置 superseded。
 * R08：审核与执行入口在同一事务内重验活动终态、任务范围与当前版本。
 */

const { CODES, fail } = require('./shared/errors');
const {
  TASK_PUBLISH,
  TASK_EXEC,
  PARTICIPANT_STATE,
  DELIVERABLES,
  SUBMISSION_STATUS,
  TEACHER_CONCLUSION,
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE
} = require('./shared/constants');
const { participantId, submissionId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { writeNotify, roleRecipients } = require('./shared/notify');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { judgeAndClose, collectTaskIds } = require('./shared/autoClose');

/** 任务是否含剪辑成片：决定审核链是否需要老师终审（CL-014）。 */
function hasEditedVideo(task) {
  return (
    Array.isArray(task.deliverables) && task.deliverables.indexOf(DELIVERABLES.EDITED_VIDEO) >= 0
  );
}

/** 唯一可被负责人审核的是「最终提交」版本（submittedById 为交付责任人）。 */
function isFinalSubmission(sub) {
  return !!sub && !!sub.submittedById;
}

function isReviewPending(status) {
  return (
    status === SUBMISSION_STATUS.PENDING_REVIEW ||
    status === SUBMISSION_STATUS.DIRECTOR_REVIEW ||
    status === SUBMISSION_STATUS.TEACHER_REVIEW_PENDING
  );
}

function union(list, value) {
  const out = (list || []).slice();
  if (out.indexOf(value) < 0) out.push(value);
  return out;
}

/** 活动必须为「已承接、未关闭未取消」（CL-005、CL-006、CL-017）。 */
function assertActivityActive(a) {
  if (!a) fail(CODES.GEN_INVALID, 'activity not found');
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.DEL_BAD_STATE, 'activity closed');
  }
  if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED)
    fail(CODES.DEL_BAD_STATE, 'activity not accepted');
}

/** 任务必须仍在有效必要范围内（R08：移出/取消后旧提交不可审核）。 */
function assertTaskInScope(t) {
  if (t.publishStatus !== TASK_PUBLISH.PUBLISHED) fail(CODES.DEL_BAD_STATE, 'task not in scope');
}

async function reviewRecipients(tx, task, preview, directors) {
  if (Array.isArray(task.activeParticipantMemberIds))
    return task.activeParticipantMemberIds.concat(directors);
  const members = [];
  for (const p of preview) {
    const current = await tx.get('taskParticipants', p._id);
    if (current && current.state === PARTICIPANT_STATE.ACTIVE) members.push(current.memberId);
  }
  return members.concat(directors);
}

const actions = {
  /** R10：提交版本查询（含最终提交的贡献快照），供负责人从列表选择审核。 */
  'delivery.listSubmissions': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const [items, tasks, activities, members] = await Promise.all([
      store.find('submissions', filter),
      store.find('tasks', {}),
      store.find('activities', {}),
      store.find('members', {})
    ]);
    const taskMap = {};
    tasks.forEach((t) => {
      taskMap[t._id] = t;
    });
    const actMap = {};
    activities.forEach((a) => {
      actMap[a._id] = a;
    });
    const memberMap = {};
    members.forEach((m) => {
      memberMap[m._id] = m.name || '';
    });
    const out = items
      .map((s) => cropDoc(ctx.roles, OBJECTS.SUBMISSION, s))
      .filter((s) => s != null)
      .map((s) => {
        const task = taskMap[s.taskId];
        const act = task ? actMap[task.activityId] : null;
        let content = s.content;
        if (content && Array.isArray(content.contributions)) {
          content = {
            ...content,
            contributions: content.contributions.map((c) => ({
              ...c,
              contributorName: memberMap[c.contributorId] || ''
            }))
          };
        }
        return {
          ...s,
          content,
          taskName: task ? task.name : null,
          activityName: act ? act.name : '',
          taskCategory: task ? task.category : '',
          taskDeliverables: task ? task.deliverables || [] : [],
          needsTeacherReview: task ? hasEditedVideo(task) : false,
          submittedByName: s.submittedById ? memberMap[s.submittedById] || '' : '',
          contributorName: s.contributorId ? memberMap[s.contributorId] || '' : '',
          reviewByName: s.reviewBy ? memberMap[s.reviewBy] || '' : ''
        };
      });
    out.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return { submissions: out };
  },

  /**
   * R12、CL-006/ACT-007：活动取消或关闭后，受控登记实际贡献人与部分成果事实。
   * 只追加历史记录，不恢复任务执行、不改变完成状态或活动终态。
   */
  'delivery.appendHistoricalContribution': async (store, ctx, args) => {
    const { taskId, contributorId, content, note } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!contributorId) fail(CODES.GEN_INVALID, 'contributorId required');
    if (content == null) fail(CODES.GEN_INVALID, 'content required');

    const task = await store.get('tasks', taskId);
    if (!task) fail(CODES.GEN_INVALID, 'task not found');
    const activity = await store.get('activities', task.activityId);
    if (!activity) fail(CODES.GEN_INVALID, 'activity not found');
    if (
      activity.closeStatus !== ACTIVITY_CLOSE.CANCELLED &&
      activity.closeStatus !== ACTIVITY_CLOSE.CLOSED
    ) {
      fail(CODES.DEL_BAD_STATE, 'activity not terminal');
    }
    const member = await store.get('members', contributorId);
    if (!member) fail(CODES.GEN_INVALID, 'contributor not found');

    const subsPreview = await store.find('submissions', { taskId });
    let out = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      const a = await tx.get('activities', t.activityId);
      if (!a || a.closeStatus !== ACTIVITY_CLOSE.CANCELLED) {
        if (!a || a.closeStatus !== ACTIVITY_CLOSE.CLOSED)
          fail(CODES.DEL_BAD_STATE, 'activity not terminal');
      }
      const seq = (typeof t.submissionSeq === 'number' ? t.submissionSeq : subsPreview.length) + 1;
      const sid = submissionId(taskId, seq);
      await tx.setDoc('submissions', sid, {
        taskId,
        version: seq,
        contributorId,
        submittedById: null,
        content,
        status: SUBMISSION_STATUS.HISTORICAL,
        kind: 'historical',
        note: note || null,
        recordedBy: ctx.memberId,
        recordedAt: new Date()
      });
      await tx.update('tasks', taskId, {
        submissionSeq: seq,
        contributionSubmissionIds: union(t.contributionSubmissionIds, sid)
      });
      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'historical_contribution_record',
        objectType: 'submission',
        objectId: sid,
        result: 'success',
        after: { taskId, contributorId, note: note || null }
      });
      out = { submissionId: sid, version: seq };
    });
    return out;
  },

  /** DEL-001、CL-005：成员反馈进度/异常；交付责任人维护任务级执行状态。 */
  'delivery.reportProgress': async (store, ctx, args) => {
    const { taskId, status, anomaly } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!status && !anomaly) fail(CODES.GEN_INVALID, 'status or anomaly required');
    const memberId = ctx.memberId;

    // 事务外定位参与记录；事务内按 ID 重读。
    const participantPreview =
      (await store.get('taskParticipants', participantId(taskId, memberId))) ||
      (await store.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));

    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      assertTaskInScope(t);
      assertActivityActive(await tx.get('activities', t.activityId));
      if (t.status === TASK_EXEC.DONE) fail(CODES.DEL_BAD_STATE, 'task already done');

      let p = null;
      if (participantPreview) {
        const fresh = await tx.get('taskParticipants', participantPreview._id);
        if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE && fresh.memberId === memberId)
          p = fresh;
      }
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
          summary: { taskId, taskName: t.name, memberId, anomaly }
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

    const participantPreview =
      (await store.get('taskParticipants', participantId(taskId, memberId))) ||
      (await store.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));
    const subsPreview = await store.find('submissions', { taskId });

    let out = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      assertTaskInScope(t);
      assertActivityActive(await tx.get('activities', t.activityId));
      if (t.status === TASK_EXEC.DONE) fail(CODES.DEL_BAD_STATE, 'task already done');

      let p = null;
      if (participantPreview) {
        const fresh = await tx.get('taskParticipants', participantPreview._id);
        if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE && fresh.memberId === memberId)
          p = fresh;
      }
      if (!p) fail(CODES.DEL_BAD_STATE, 'not active participant');

      const seq = (typeof t.submissionSeq === 'number' ? t.submissionSeq : subsPreview.length) + 1;
      const sid = submissionId(taskId, seq);
      await tx.setDoc('submissions', sid, {
        taskId,
        version: seq,
        contributorId: memberId,
        submittedById: null,
        content,
        status: SUBMISSION_STATUS.PENDING_REVIEW,
        parentVersionId: null
      });
      out = { submissionId: sid, version: seq };

      await tx.update('tasks', taskId, {
        submissionSeq: seq,
        contributionSubmissionIds: union(t.contributionSubmissionIds, sid)
      });

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'contribution_submit',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { version: seq, content }
      });
    });
    return out;
  },

  /** DEL-002、CL-005：仅当前交付责任人代表整项任务最终提交，进入适用审核链。 */
  'delivery.finalSubmit': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    const memberId = ctx.memberId;

    const ownerPreview =
      (await store.get('taskParticipants', participantId(taskId, memberId))) ||
      (await store.findOne('taskParticipants', {
        taskId,
        memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));
    const subsPreview = await store.find('submissions', { taskId });

    let out = null;
    await store.runTransaction(async (tx) => {
      const t = await tx.get('tasks', taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      assertTaskInScope(t);
      assertActivityActive(await tx.get('activities', t.activityId));
      if (t.status === TASK_EXEC.DONE) fail(CODES.DEL_BAD_STATE, 'task already done');
      if (!t.deliverOwnerId) fail(CODES.DEL_NO_OWNER, 'no deliver owner');
      if (t.deliverOwnerId !== memberId) fail(CODES.DEL_NO_OWNER, 'not deliver owner');

      let owner = null;
      if (ownerPreview) {
        const fresh = await tx.get('taskParticipants', ownerPreview._id);
        if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE && fresh.memberId === memberId)
          owner = fresh;
      }
      if (!owner) fail(CODES.DEL_NO_OWNER, 'owner not active participant');

      // R07：旧待审最终版本全部置 superseded，只有最新版本可审核。
      const finalIds = Array.isArray(t.finalSubmissionIds)
        ? t.finalSubmissionIds.slice()
        : subsPreview.filter(isFinalSubmission).map((s) => s._id);
      for (const id of finalIds) {
        const fresh = await tx.get('submissions', id);
        if (fresh && isReviewPending(fresh.status)) {
          await tx.update('submissions', id, { status: SUBMISSION_STATUS.SUPERSEDED });
        }
      }

      // 固定本次所审贡献集合（R10）：按提交时的贡献记录快照，不随后续修改漂移。
      const contributions = [];
      const contributionIds = Array.isArray(t.contributionSubmissionIds)
        ? t.contributionSubmissionIds
        : subsPreview.filter((s) => !s.submittedById && s.contributorId).map((s) => s._id);
      for (const id of contributionIds) {
        const fresh = await tx.get('submissions', id);
        if (fresh && !fresh.submittedById && fresh.contributorId) {
          contributions.push({
            submissionId: fresh._id,
            contributorId: fresh.contributorId,
            content: fresh.content
          });
        }
      }

      const seq = (typeof t.submissionSeq === 'number' ? t.submissionSeq : subsPreview.length) + 1;
      const sid = submissionId(taskId, seq);
      const parentVersionId = t.currentFinalSubmissionId || null;
      const subStatus = hasEditedVideo(t)
        ? SUBMISSION_STATUS.DIRECTOR_REVIEW
        : SUBMISSION_STATUS.PENDING_REVIEW;
      const taskStatus = hasEditedVideo(t) ? TASK_EXEC.DIRECTOR_REVIEW : TASK_EXEC.PENDING_REVIEW;

      await tx.setDoc('submissions', sid, {
        taskId,
        version: seq,
        contributorId: null,
        submittedById: memberId,
        content: { contributions },
        status: subStatus,
        parentVersionId
      });
      await tx.update('tasks', taskId, {
        status: taskStatus,
        submissionSeq: seq,
        currentFinalSubmissionId: sid,
        finalSubmissionIds: union(finalIds, sid)
      });
      out = { submissionId: sid, version: seq };

      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'task_final_submit',
        objectType: 'task',
        objectId: taskId,
        result: 'success',
        after: { version: seq, parentVersionId, contributions: contributions.length }
      });
    });
    return out;
  },

  /** DEL-003/004/006、CL-013/014：普通素材负责人确认完成；成片负责人初审转待老师终审；禁自审。 */
  'delivery.reviewDeliverable': async (store, ctx, args) => {
    const { submissionId: subId, result, reason } = args || {};
    if (!subId) fail(CODES.GEN_INVALID, 'submissionId required');
    if (result !== 'approve' && result !== 'reject') fail(CODES.GEN_INVALID, 'invalid result');
    if (result === 'reject' && !reason) fail(CODES.GEN_INVALID, 'reason required for reject');
    const memberId = ctx.memberId;

    // 事务外定位任务/活动/参与记录与任务集合；事务内按 ID 重读。
    const subPreview = await store.get('submissions', subId);
    if (!subPreview) fail(CODES.GEN_INVALID, 'submission not found');
    if (!isFinalSubmission(subPreview)) fail(CODES.DEL_BAD_STATE, 'not a final submission');
    const taskPreview = await store.get('tasks', subPreview.taskId);
    if (!taskPreview) fail(CODES.GEN_INVALID, 'task not found');
    const participantsPreview = await store.find('taskParticipants', { taskId: taskPreview._id });
    const subsPreview = await store.find('submissions', { taskId: taskPreview._id });
    const directors = await roleRecipients(store, ['image_director']);
    const activePreview = await store.find('taskParticipants', {
      taskId: taskPreview._id,
      state: PARTICIPANT_STATE.ACTIVE
    });
    const taskIds = await collectTaskIds(store, taskPreview.activityId);
    const currentFinalPreview =
      taskPreview.currentFinalSubmissionId ||
      (subsPreview.filter(isFinalSubmission).slice(-1)[0] || {})._id ||
      null;

    await store.runTransaction(async (tx) => {
      const s = await tx.get('submissions', subId);
      if (!s) fail(CODES.GEN_INVALID, 'submission not found');
      if (!isFinalSubmission(s)) fail(CODES.DEL_BAD_STATE, 'not a final submission');
      if (
        s.status !== SUBMISSION_STATUS.PENDING_REVIEW &&
        s.status !== SUBMISSION_STATUS.DIRECTOR_REVIEW
      ) {
        fail(CODES.DEL_BAD_STATE, 'submission not reviewable');
      }
      const t = await tx.get('tasks', s.taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      assertTaskInScope(t);
      assertActivityActive(await tx.get('activities', t.activityId));
      if (t.status === TASK_EXEC.DONE) fail(CODES.DEL_BAD_STATE, 'task already done');

      // R07：只允许审核任务当前有效的最终版本。
      const currentFinalId = t.currentFinalSubmissionId || currentFinalPreview;
      if (currentFinalId && currentFinalId !== subId) {
        fail(CODES.DEL_BAD_STATE, 'not current final submission');
      }

      // 曾参与任务者不得审核该任务成果（CL-013）。
      for (const p of participantsPreview) {
        const fresh = await tx.get('taskParticipants', p._id);
        if (fresh && fresh.memberId === memberId)
          fail(CODES.DEL_SELF_REVIEW, 'self review forbidden');
      }

      const now = new Date();
      if (result === 'reject') {
        await tx.update('submissions', subId, {
          status: SUBMISSION_STATUS.RETURNED,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'reject',
          reviewReason: reason
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.RETURNED });
      } else if (s.status === SUBMISSION_STATUS.PENDING_REVIEW) {
        // 普通素材：负责人确认即完成整项任务（DEL-003）。
        await tx.update('submissions', subId, {
          status: SUBMISSION_STATUS.DONE,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'approve',
          reviewReason: reason || null
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.DONE });
        await judgeAndClose(tx, t.activityId, taskIds, {
          actorId: memberId,
          roleAtOp: ctx.roles,
          source: 'deliverable_review'
        });
      } else {
        // 成片初审：转待老师终审，不计完成（DEL-004）。
        await tx.update('submissions', subId, {
          status: SUBMISSION_STATUS.TEACHER_REVIEW_PENDING,
          reviewBy: memberId,
          reviewAt: now,
          reviewResult: 'approve',
          reviewReason: null
        });
        await tx.update('tasks', t._id, { status: TASK_EXEC.TEACHER_REVIEW_PENDING });
      }

      await writeNotify(tx, {
        eventId: 'deliverable-review:' + subId,
        recipients: [s.submittedById].concat(
          await reviewRecipients(tx, t, activePreview, directors)
        ),
        type: 'deliverable_reviewed',
        summary: {
          taskId: t._id,
          taskName: t.name,
          result,
          reason: result === 'reject' ? reason : null
        }
      });
      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: result === 'reject' ? 'deliverable_returned' : 'deliverable_review',
        objectType: 'submission',
        objectId: subId,
        result: 'success',
        after: { result },
        reason: reason || null
      });
    });
    return {};
  },

  /** DEL-004/005、CL-014：老师线下终审登记，缺必填不完成；通过完成、不通过退回重审。 */
  'delivery.registerTeacherReview': async (store, ctx, args) => {
    const { submissionId: subId, teacherName, actualReviewAt, conclusion, basis } = args || {};
    if (!subId) fail(CODES.GEN_INVALID, 'submissionId required');
    if (!teacherName || !actualReviewAt || !conclusion || !basis) {
      fail(CODES.DEL_MISSING_FIELD, 'missing teacher review field');
    }
    if (conclusion !== TEACHER_CONCLUSION.PASSED && conclusion !== TEACHER_CONCLUSION.FAILED) {
      fail(CODES.GEN_INVALID, 'invalid conclusion');
    }
    const memberId = ctx.memberId;

    const subPreview = await store.get('submissions', subId);
    if (!subPreview) fail(CODES.GEN_INVALID, 'submission not found');
    const taskPreview = await store.get('tasks', subPreview.taskId);
    if (!taskPreview) fail(CODES.GEN_INVALID, 'task not found');
    const subsPreview = await store.find('submissions', { taskId: taskPreview._id });
    const directors = await roleRecipients(store, ['image_director']);
    const activePreview = await store.find('taskParticipants', {
      taskId: taskPreview._id,
      state: PARTICIPANT_STATE.ACTIVE
    });
    const taskIds = await collectTaskIds(store, taskPreview.activityId);
    const currentFinalPreview =
      taskPreview.currentFinalSubmissionId ||
      (subsPreview.filter(isFinalSubmission).slice(-1)[0] || {})._id ||
      null;

    await store.runTransaction(async (tx) => {
      const s = await tx.get('submissions', subId);
      if (!s) fail(CODES.GEN_INVALID, 'submission not found');
      if (s.status !== SUBMISSION_STATUS.TEACHER_REVIEW_PENDING) {
        fail(CODES.DEL_BAD_STATE, 'not pending teacher review');
      }
      const t = await tx.get('tasks', s.taskId);
      if (!t) fail(CODES.GEN_INVALID, 'task not found');
      assertTaskInScope(t);
      assertActivityActive(await tx.get('activities', t.activityId));

      const currentFinalId = t.currentFinalSubmissionId || currentFinalPreview;
      if (currentFinalId && currentFinalId !== subId) {
        fail(CODES.DEL_BAD_STATE, 'not current final submission');
      }

      const now = new Date();
      await tx.insert('teacherReviews', {
        submissionId: subId,
        teacherName,
        actualReviewAt: new Date(actualReviewAt),
        conclusion,
        basis,
        recordedBy: memberId,
        recordedAt: now
      });

      const passed = conclusion === TEACHER_CONCLUSION.PASSED;
      await tx.update('submissions', subId, {
        status: passed ? SUBMISSION_STATUS.DONE : SUBMISSION_STATUS.RETURNED
      });
      await tx.update('tasks', t._id, { status: passed ? TASK_EXEC.DONE : TASK_EXEC.RETURNED });
      if (passed) {
        await judgeAndClose(tx, t.activityId, taskIds, {
          actorId: memberId,
          roleAtOp: ctx.roles,
          source: 'teacher_review'
        });
      }

      await writeNotify(tx, {
        eventId: 'teacher-review:' + subId,
        recipients: [s.submittedById].concat(
          await reviewRecipients(tx, t, activePreview, directors)
        ),
        type: 'teacher_reviewed',
        summary: { taskId: t._id, taskName: t.name, conclusion }
      });
      await writeAudit(tx, {
        actorId: memberId,
        roleAtOp: ctx.roles,
        type: 'teacher_review_register',
        objectType: 'submission',
        objectId: subId,
        result: 'success',
        after: { teacherName, conclusion }
      });
    });
    return {};
  }
};

module.exports = { actions };
