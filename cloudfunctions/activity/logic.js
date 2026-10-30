/**
 * activity 云函数业务逻辑：活动录入/编辑、审核（承接/拒绝/补充）、重大变更复核（ACT-001~005、CL-007、CL-011）。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  ACTIVITY_TYPE,
  ACTIVITY_REVIEW,
  MAJOR_CHANGE,
  ACTIVITY_DECISION,
  MAJOR_CHANGE_DECISION,
  ACTIVITY_CLOSE,
  TASK_EXEC,
  PARTICIPANT_STATE,
  EXIT_STATUS
} = require('./shared/constants');
const { participantId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { writeNotify } = require('./shared/notify');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { unionIds, judgeAndClose, collectTaskIds } = require('./shared/autoClose');

// 活动业务内容字段（可录入/编辑）。状态类字段由状态机控制，不开放直接写入。
const CONTENT_FIELDS = [
  'name',
  'form',
  'time',
  'place',
  'host',
  'externalContact',
  'mediaRequirement',
  'shootingFocus',
  'mediaUsage',
  'deliverDeadline',
  'attachmentNote',
  'guidanceTypeId'
];

// 已承接后发生改变须先复核的「重大」字段（CL-011：时间/地点/形式/影像范围/对外交付截止）。
const MAJOR_FIELDS = ['time', 'place', 'form', 'mediaRequirement', 'deliverDeadline'];

function assertFieldsSubset(fields) {
  for (const k of Object.keys(fields)) {
    if (CONTENT_FIELDS.indexOf(k) < 0) fail(CODES.GEN_INVALID, 'disallowed field: ' + k);
  }
}

async function getActivity(store, activityId) {
  const a = await store.get('activities', activityId);
  if (!a) fail(CODES.GEN_INVALID, 'activity not found');
  return a;
}

/** CR001-FR-006：指导类型必须存在；停用类型允许保留在活动上，发布时按未匹配处理。 */
async function assertGuidanceType(store, typeId) {
  if (!typeId) return;
  const t = await store.get('guidanceTypes', typeId);
  if (!t) fail(CODES.GUIDE_TYPE_INVALID, 'guidance type not found');
}

function assertOpen(a) {
  if (a.closeStatus === ACTIVITY_CLOSE.CLOSED || a.closeStatus === ACTIVITY_CLOSE.CANCELLED) {
    fail(CODES.ACT_NOT_EDITABLE, 'activity is closed');
  }
}

const actions = {
  /** VIEW-001、CL-010：按角色裁剪返回活动列表（行政/负责人全量，干事仅必要字段）。 */
  'activity.list': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const activities = await store.find('activities', filter);
    const cropped = activities
      .map((a) => cropDoc(ctx.roles, OBJECTS.ACTIVITY, a))
      .filter((a) => a != null);
    return { activities: cropped };
  },

  /** ACT-001/002/003：行政录入活动对接单，初始为 draft。 */
  'activity.createActivity': async (store, ctx, args) => {
    const required = ['name', 'form', 'time', 'place', 'host', 'mediaRequirement'];
    for (const k of required) {
      if (!args || args[k] === undefined || args[k] === '')
        fail(CODES.GEN_INVALID, k + ' required');
    }
    const fields = { externalContact: null };
    CONTENT_FIELDS.forEach((k) => {
      if (args[k] !== undefined) fields[k] = args[k];
    });
    const guidanceTypeId = fields.guidanceTypeId || null;
    await assertGuidanceType(store, guidanceTypeId);
    fields.guidanceTypeId = guidanceTypeId;
    const activity = await store.insert(
      'activities',
      Object.assign({}, fields, {
        type: ACTIVITY_TYPE.ORIGINAL,
        reviewStatus: ACTIVITY_REVIEW.DRAFT,
        majorChangeStatus: MAJOR_CHANGE.NONE,
        closeStatus: ACTIVITY_CLOSE.OPEN,
        createdBy: ctx.memberId
      })
    );
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'activity_create',
      objectType: 'activity',
      objectId: activity._id,
      result: 'success',
      after: {
        name: args.name,
        form: args.form,
        time: args.time,
        place: args.place,
        host: args.host
      }
    });
    return { activityId: activity._id };
  },

  /** ACT-005、CL-011：编辑内容；已承接后「重大字段」须走变更复核，非业务备注/联系方式可直接留痕。 */
  'activity.updateActivity': async (store, ctx, args) => {
    const { activityId, fields } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    if (!fields || typeof fields !== 'object' || !Object.keys(fields).length) {
      fail(CODES.GEN_INVALID, 'fields required');
    }
    assertFieldsSubset(fields);
    if (fields.guidanceTypeId !== undefined) {
      fields.guidanceTypeId = fields.guidanceTypeId || null;
      await assertGuidanceType(store, fields.guidanceTypeId);
    }
    const a = await getActivity(store, activityId);
    assertOpen(a);
    if (a.reviewStatus === ACTIVITY_REVIEW.PENDING_REVIEW) {
      fail(CODES.ACT_NOT_EDITABLE, 'activity under review');
    }
    if (a.reviewStatus === ACTIVITY_REVIEW.ACCEPTED) {
      for (const k of Object.keys(fields)) {
        if (MAJOR_FIELDS.indexOf(k) >= 0) {
          fail(CODES.ACT_NOT_EDITABLE, 'major field change requires review');
        }
      }
    }
    const before = {};
    Object.keys(fields).forEach((k) => {
      before[k] = a[k];
    });
    await store.update('activities', activityId, fields);
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'activity_update',
      objectType: 'activity',
      objectId: activityId,
      result: 'success',
      before,
      after: fields
    });
    return {};
  },

  /** ACT-004、CL-011：行政提交待审核（首次提交，或补充/拒绝后重提）。 */
  'activity.submitReview': async (store, ctx, args) => {
    const { activityId } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    const a = await getActivity(store, activityId);
    assertOpen(a);
    const submittable = [
      ACTIVITY_REVIEW.DRAFT,
      ACTIVITY_REVIEW.REJECTED,
      ACTIVITY_REVIEW.NEED_MORE
    ];
    if (submittable.indexOf(a.reviewStatus) < 0) {
      fail(CODES.ACT_BAD_STATE, 'not submittable');
    }
    await store.update('activities', activityId, { reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'activity_submit_review',
      objectType: 'activity',
      objectId: activityId,
      result: 'success',
      before: { reviewStatus: a.reviewStatus },
      after: { reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW }
    });
    return {};
  },

  /** ACT-004、CL-011：负责人三类审核决定（承接/拒绝/补充）并留痕。 */
  'activity.reviewDecision': async (store, ctx, args) => {
    const { activityId, decision, reason } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    const values = Object.values(ACTIVITY_DECISION);
    if (values.indexOf(decision) < 0) fail(CODES.GEN_INVALID, 'invalid decision');
    const a = await getActivity(store, activityId);
    if (a.reviewStatus !== ACTIVITY_REVIEW.PENDING_REVIEW)
      fail(CODES.ACT_BAD_STATE, 'not pending review');
    if (
      (decision === ACTIVITY_DECISION.REJECT || decision === ACTIVITY_DECISION.NEED_MORE) &&
      !reason
    ) {
      fail(CODES.GEN_INVALID, 'reason required');
    }
    const next = {
      [ACTIVITY_DECISION.ACCEPT]: ACTIVITY_REVIEW.ACCEPTED,
      [ACTIVITY_DECISION.REJECT]: ACTIVITY_REVIEW.REJECTED,
      [ACTIVITY_DECISION.NEED_MORE]: ACTIVITY_REVIEW.NEED_MORE
    }[decision];
    await store.update('activities', activityId, { reviewStatus: next });
    await store.insert('activityDecisions', {
      activityId,
      kind: 'review',
      decision,
      reason: reason || null,
      before: { reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW },
      after: { reviewStatus: next },
      decidedBy: ctx.memberId,
      decidedAt: new Date()
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'activity_review_decision',
      objectType: 'activity',
      objectId: activityId,
      result: 'success',
      before: { reviewStatus: ACTIVITY_REVIEW.PENDING_REVIEW },
      after: { reviewStatus: next, decision },
      reason: reason || null
    });
    return {};
  },

  /** ACT-005、CL-011：行政提交重大变更复核（带前后内容与原因），原生效要求暂时保留。 */
  'activity.submitMajorChange': async (store, ctx, args) => {
    const { activityId, before, after, reason } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    const a = await getActivity(store, activityId);
    assertOpen(a);
    if (a.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED) fail(CODES.ACT_NOT_ACCEPTED, 'not accepted');
    if (a.majorChangeStatus === MAJOR_CHANGE.PENDING)
      fail(CODES.ACT_BAD_STATE, 'major change already pending');
    if (!reason) fail(CODES.GEN_INVALID, 'reason required');
    if (!before || !after || typeof before !== 'object' || typeof after !== 'object') {
      fail(CODES.GEN_INVALID, 'before/after required');
    }
    assertFieldsSubset(after);
    await store.update('activities', activityId, {
      majorChangeStatus: MAJOR_CHANGE.PENDING,
      majorChangeRequest: {
        before,
        after,
        reason,
        submittedBy: ctx.memberId,
        submittedAt: new Date()
      }
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'activity_major_change_submit',
      objectType: 'activity',
      objectId: activityId,
      result: 'success',
      before,
      after,
      reason
    });
    return {};
  },

  /** ACT-005、CL-011、R11：负责人复核重大变更；通过整体生效，拒绝保留原要求，并重算自动关闭。 */
  'activity.reviewMajorChange': async (store, ctx, args) => {
    const { activityId, decision, reason } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');
    const values = Object.values(MAJOR_CHANGE_DECISION);
    if (values.indexOf(decision) < 0) fail(CODES.GEN_INVALID, 'invalid decision');
    const taskIds = await collectTaskIds(store, activityId);

    return store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      if (a.majorChangeStatus !== MAJOR_CHANGE.PENDING)
        fail(CODES.ACT_BAD_STATE, 'no pending major change');
      const req = a.majorChangeRequest;
      if (!req) fail(CODES.ACT_BAD_STATE, 'missing major change request');
      if (decision === MAJOR_CHANGE_DECISION.REJECTED && !reason)
        fail(CODES.GEN_INVALID, 'reason required');

      const nextStatus =
        decision === MAJOR_CHANGE_DECISION.APPROVED ? MAJOR_CHANGE.APPROVED : MAJOR_CHANGE.REJECTED;
      const patch = { majorChangeStatus: nextStatus, majorChangeRequest: null };
      let affectedTasks = 0;

      if (decision === MAJOR_CHANGE_DECISION.APPROVED) {
        Object.assign(patch, req.after); // 通过：整体应用待复核的新内容
        // 影像范围/对外交付截止变化会使既有完成结果不再满足新要求，须退回重审后再关闭。
        const affectsDelivery = Object.keys(req.after || {}).some(
          (k) => k === 'mediaRequirement' || k === 'deliverDeadline'
        );
        if (affectsDelivery) {
          for (const id of unionIds(a.requiredTaskIds, taskIds)) {
            const t = await tx.get('tasks', id);
            if (!t || t.required === false) continue;
            if (t.status !== TASK_EXEC.DONE) continue;
            if (t.currentFinalSubmissionId) {
              const s = await tx.get('submissions', t.currentFinalSubmissionId);
              if (s && s.status === 'done') {
                await tx.update('submissions', s._id, { status: 'returned' });
              }
            }
            await tx.update('tasks', id, {
              status: TASK_EXEC.RETURNED,
              currentFinalSubmissionId: null
            });
            affectedTasks += 1;
          }
        }
      }

      await tx.update('activities', activityId, patch);
      await tx.insert('activityDecisions', {
        activityId,
        kind: 'major_change',
        decision,
        reason: reason || null,
        before: req.before,
        after: req.after,
        decidedBy: ctx.memberId,
        decidedAt: new Date()
      });

      // R11：变更决定解除阻塞后，若其余关闭条件满足应立即自动关闭（含拒绝保留原要求）。
      await judgeAndClose(tx, activityId, taskIds, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        source: 'major_change_review'
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'activity_major_change_review',
        objectType: 'activity',
        objectId: activityId,
        result: 'success',
        before: req.before,
        after: Object.assign({}, req.after, { affectedTasks }),
        reason: reason || null
      });
      return {};
    });
  },

  /** ACT-006/007、CL-006、NFR-004/006：行政直接取消未关闭活动，停止未完成任务、终态待退出申请、保留历史。 */
  'activity.cancelActivity': async (store, ctx, args) => {
    const { activityId, reason } = args || {};
    if (!activityId) fail(CODES.GEN_INVALID, 'activityId required');

    // 事务只支持 doc 操作：事务外查询任务与关联记录，事务内按 ID 重读并重验（R02）。
    const tasksPreview = await store.find('tasks', { activityId });
    const participantsPreview = await store.find('taskParticipants', {});
    const pendingExitPreview = await store.find('exitRequests', { status: EXIT_STATUS.PENDING });

    await store.runTransaction(async (tx) => {
      const a = await tx.get('activities', activityId);
      if (!a) fail(CODES.GEN_INVALID, 'activity not found');
      // 取消是终态：已关闭/已取消均拒绝，关闭与取消不能同时成立（US07-AC04、SC-007）。
      assertOpen(a);

      const now = new Date();
      await tx.update('activities', activityId, {
        closeStatus: ACTIVITY_CLOSE.CANCELLED,
        cancelledAt: now
      });

      const taskIds = unionIds(
        Array.isArray(a.requiredTaskIds) ? a.requiredTaskIds : [],
        tasksPreview.map((t) => t._id)
      );
      const recipients = {};
      for (const id of taskIds) {
        const t = await tx.get('tasks', id);
        if (!t || t.activityId !== activityId) continue;

        let activeIds;
        if (Array.isArray(t.activeParticipantMemberIds)) {
          activeIds = t.activeParticipantMemberIds.slice();
        } else {
          activeIds = [];
          for (const p of participantsPreview) {
            if (p.taskId !== id || p.state !== PARTICIPANT_STATE.ACTIVE) continue;
            const fresh = await tx.get('taskParticipants', p._id);
            if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE) activeIds.push(fresh.memberId);
          }
        }

        const endedDocIds = {};
        for (const mid of activeIds) {
          const pid = participantId(id, mid);
          let p = await tx.get('taskParticipants', pid);
          if (!p || p.state !== PARTICIPANT_STATE.ACTIVE) {
            const seeded = participantsPreview.find(
              (x) => x.taskId === id && x.memberId === mid && x.state === PARTICIPANT_STATE.ACTIVE
            );
            if (seeded) p = await tx.get('taskParticipants', seeded._id);
          }
          if (p && p.state === PARTICIPANT_STATE.ACTIVE) {
            await tx.update('taskParticipants', p._id, {
              state: PARTICIPANT_STATE.ENDED_BY_CANCEL,
              isDeliverOwner: false,
              leftAt: now
            });
            endedDocIds[p._id] = true;
            recipients[p.memberId] = true;
          }
        }
        // 兼容历史随机 ID 参与记录：不在聚合字段中的 active 记录同样结束。
        for (const p of participantsPreview) {
          if (p.taskId !== id || p.state !== PARTICIPANT_STATE.ACTIVE || endedDocIds[p._id])
            continue;
          const fresh = await tx.get('taskParticipants', p._id);
          if (fresh && fresh.state === PARTICIPANT_STATE.ACTIVE) {
            await tx.update('taskParticipants', p._id, {
              state: PARTICIPANT_STATE.ENDED_BY_CANCEL,
              isDeliverOwner: false,
              leftAt: now
            });
            recipients[fresh.memberId] = true;
          }
        }

        // 停止未完成任务：清空交付责任人；已完成任务保留完成事实（含完成时的责任人）。
        const patch = {
          activeParticipantMemberIds: [],
          pendingExitRequestIds: []
        };
        if (
          t.status !== TASK_EXEC.DONE &&
          t.deliverOwnerId &&
          activeIds.indexOf(t.deliverOwnerId) >= 0
        ) {
          patch.deliverOwnerId = null;
        }
        await tx.update('tasks', id, patch);

        // 待退出申请因取消结束，不再释放名额（CL-006）。
        const candidates = unionIds(
          Array.isArray(t.pendingExitRequestIds) ? t.pendingExitRequestIds : [],
          pendingExitPreview.filter((r) => r.taskId === id).map((r) => r._id)
        );
        for (const rid of candidates) {
          const fresh = await tx.get('exitRequests', rid);
          if (fresh && fresh.status === EXIT_STATUS.PENDING) {
            await tx.update('exitRequests', rid, {
              status: EXIT_STATUS.ENDED_BY_CANCEL,
              decidedBy: ctx.memberId,
              decidedAt: now
            });
          }
        }
      }

      await writeNotify(tx, {
        eventId: 'activity-cancel:' + activityId,
        recipients: Object.keys(recipients),
        type: 'activity_cancelled',
        summary: { activityId, reason: reason || null }
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'activity_cancel',
        objectType: 'activity',
        objectId: activityId,
        result: 'success',
        before: { closeStatus: a.closeStatus },
        after: { closeStatus: ACTIVITY_CLOSE.CANCELLED, cancelledAt: now },
        reason: reason || null
      });
    });
    return {};
  }
};

module.exports = { actions };
