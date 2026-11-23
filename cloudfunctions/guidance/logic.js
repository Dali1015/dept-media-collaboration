/**
 * guidance 云函数业务逻辑：指导类型、拍摄模板、启用索引与任务指导（CR-001）。
 * 关联：CR001-FR-001—018、CR001-US01/US03。
 * 纯逻辑（无 wx-server-sdk 直接依赖），由契约测试注入 fake store 直接调用。
 */

const { CODES, fail } = require('./shared/errors');
const {
  GUIDANCE_TYPE_STATUS,
  GUIDANCE_TEMPLATE_STATUS,
  TASK_PUBLISH,
  TASK_MODE,
  TASK_EXEC,
  ACTIVITY_REVIEW,
  ACTIVITY_CLOSE,
  PARTICIPANT_STATE,
  EXIT_STATUS,
  SUBMISSION_STATUS
} = require('./shared/constants');
const { participantId, checkStateId } = require('./shared/ids');
const { writeAudit } = require('./shared/audit');
const { OBJECTS, cropDoc } = require('./shared/permission');
const { isApplicable } = require('./shared/guidanceSnapshot');

function clean(value) {
  return String(value == null ? '' : value).trim();
}

/** 归一化模板关键画面：顺序唯一、说明必填、条目 ID 唯一、样片核验身份由服务端记录。 */
function normalizeFrames(frames, ctx) {
  if (!Array.isArray(frames) || frames.length === 0) {
    fail(CODES.GUIDE_TEMPLATE_INVALID, 'frames required');
  }
  const orders = {};
  const frameIds = {};
  const itemIds = {};
  const now = new Date();

  const normalized = frames.map((f, index) => {
    const raw = f || {};
    const order = typeof raw.order === 'number' ? raw.order : index + 1;
    if (order < 1 || orders[order])
      fail(CODES.GUIDE_TEMPLATE_INVALID, 'invalid or duplicate order');
    orders[order] = true;

    const title = clean(raw.title);
    const description = clean(raw.description);
    if (!title || !description)
      fail(CODES.GUIDE_TEMPLATE_INVALID, 'frame title/description required');

    const frameId = clean(raw.frameId) || 'f' + order;
    if (frameIds[frameId]) fail(CODES.GUIDE_TEMPLATE_INVALID, 'duplicate frameId');
    frameIds[frameId] = true;

    const samples = (Array.isArray(raw.samples) ? raw.samples : []).map((s, i) => {
      const sampleId = clean(s && s.sampleId) || frameId + '-s' + (i + 1);
      const fileId = clean(s && s.fileId);
      const verified = !!(s && s.verified === true && fileId);
      return {
        sampleId,
        fileId: fileId || null,
        sourceNote: clean(s && s.sourceNote) || null,
        verifiedBy: verified ? ctx.memberId : null,
        verifiedAt: verified ? now : null
      };
    });

    const checklistItems = (Array.isArray(raw.checklistItems) ? raw.checklistItems : []).map(
      (c, i) => {
        const itemId = clean(c && c.itemId) || frameId + '-c' + (i + 1);
        const text = clean(c && c.text);
        if (!text) fail(CODES.GUIDE_TEMPLATE_INVALID, 'checklist text required');
        if (itemIds[itemId]) fail(CODES.GUIDE_TEMPLATE_INVALID, 'duplicate checklist itemId');
        itemIds[itemId] = true;
        return { itemId, text };
      }
    );
    if (checklistItems.length === 0) {
      fail(CODES.GUIDE_TEMPLATE_INVALID, 'checklist required for frame: ' + frameId);
    }

    return { frameId, order, title, description, samples, checklistItems };
  });

  return normalized.sort((a, b) => a.order - b.order);
}

/** 启用门槛：每个关键画面至少一张已核验、可辨认的真实样片（CR001-FR-003）。 */
function assertEnabledReady(template) {
  if (!Array.isArray(template.frames) || template.frames.length === 0) {
    fail(CODES.GUIDE_MISSING_SAMPLE, 'no frames');
  }
  for (const f of template.frames) {
    const ready = (f.samples || []).some((s) => s.fileId && s.verifiedBy && s.verifiedAt);
    if (!ready) fail(CODES.GUIDE_MISSING_SAMPLE, 'frame missing verified sample: ' + f.frameId);
  }
}

const actions = {
  /** CR001-FR-001/005：负责人建立指导类型。 */
  'guidance.createType': async (store, ctx, args) => {
    const name = clean(args && args.name);
    if (!name) fail(CODES.GUIDE_TYPE_INVALID, 'type name required');
    const type = await store.insert('guidanceTypes', {
      name,
      status: GUIDANCE_TYPE_STATUS.ACTIVE,
      createdBy: ctx.memberId,
      updatedBy: ctx.memberId
    });
    await writeAudit(store, {
      actorId: ctx.memberId,
      roleAtOp: ctx.roles,
      type: 'guidance_type_create',
      objectType: 'guidanceType',
      objectId: type._id,
      result: 'success',
      after: { name }
    });
    return { typeId: type._id };
  },

  /** CR001-FR-006：行政选择类型 / 负责人维护时读取类型列表。 */
  'guidance.listTypes': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const types = await store.find('guidanceTypes', filter);
    const out = types
      .map((t) => cropDoc(ctx.roles, OBJECTS.GUIDANCE_TYPE, t))
      .filter((t) => t != null);
    out.sort((a, b) => (a.name > b.name ? 1 : -1));
    return { types: out };
  },

  /** CR001-FR-002/011：保存模板（新建或更新），版本递增；启用状态保持不变。 */
  'guidance.saveTemplate': async (store, ctx, args) => {
    const { templateId, typeId, name, frames } = args || {};
    if (!typeId) fail(CODES.GEN_INVALID, 'typeId required');
    const templateName = clean(name);
    if (!templateName) fail(CODES.GUIDE_TEMPLATE_INVALID, 'template name required');

    const type = await store.get('guidanceTypes', typeId);
    if (!type || type.status !== GUIDANCE_TYPE_STATUS.ACTIVE) {
      fail(CODES.GUIDE_TYPE_INVALID, 'guidance type not active');
    }
    const normalized = normalizeFrames(frames, ctx);

    return store.runTransaction(async (tx) => {
      let savedId = templateId || null;
      let version;
      let status;

      if (savedId) {
        const existing = await tx.get('guidanceTemplates', savedId);
        if (!existing) fail(CODES.GUIDE_TEMPLATE_INVALID, 'template not found');
        if (existing.typeId !== typeId)
          fail(CODES.GUIDE_TEMPLATE_INVALID, 'template type mismatch');
        version = (existing.version || 0) + 1;
        status = existing.status || GUIDANCE_TEMPLATE_STATUS.DRAFT;
        const next = Object.assign({}, existing, {
          typeId,
          name: templateName,
          frames: normalized,
          version,
          status,
          updatedBy: ctx.memberId
        });
        delete next._id; // doc().set 的 data 不携带 _id
        await tx.setDoc('guidanceTemplates', savedId, next);
      } else {
        const created = await tx.insert('guidanceTemplates', {
          typeId,
          name: templateName,
          frames: normalized,
          version: 1,
          status: GUIDANCE_TEMPLATE_STATUS.DRAFT,
          createdBy: ctx.memberId,
          updatedBy: ctx.memberId
        });
        savedId = created._id;
        version = 1;
        status = GUIDANCE_TEMPLATE_STATUS.DRAFT;
      }

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'guidance_template_save',
        objectType: 'guidanceTemplate',
        objectId: savedId,
        result: 'success',
        after: { typeId, name: templateName, version, status, frames: normalized.length }
      });
      return { templateId: savedId, version, status };
    });
  },

  /** CR001-FR-003/004：启用模板；同类型唯一启用，原启用模板自动停用。 */
  'guidance.enableTemplate': async (store, ctx, args) => {
    const { templateId } = args || {};
    if (!templateId) fail(CODES.GEN_INVALID, 'templateId required');

    return store.runTransaction(async (tx) => {
      const template = await tx.get('guidanceTemplates', templateId);
      if (!template) fail(CODES.GUIDE_TEMPLATE_INVALID, 'template not found');
      const type = await tx.get('guidanceTypes', template.typeId);
      if (!type || type.status !== GUIDANCE_TYPE_STATUS.ACTIVE) {
        fail(CODES.GUIDE_TYPE_INVALID, 'guidance type not active');
      }
      assertEnabledReady(template);

      const now = new Date();
      const previous = await tx.get('guidanceEnabled', template.typeId);
      if (previous && previous.templateId && previous.templateId !== templateId) {
        const old = await tx.get('guidanceTemplates', previous.templateId);
        if (old && old.status === GUIDANCE_TEMPLATE_STATUS.ENABLED) {
          await tx.update('guidanceTemplates', previous.templateId, {
            status: GUIDANCE_TEMPLATE_STATUS.DISABLED,
            disabledAt: now,
            updatedBy: ctx.memberId
          });
        }
      }

      await tx.update('guidanceTemplates', templateId, {
        status: GUIDANCE_TEMPLATE_STATUS.ENABLED,
        enabledAt: now,
        updatedBy: ctx.memberId
      });
      await tx.setDoc('guidanceEnabled', template.typeId, {
        typeId: template.typeId,
        templateId,
        enabledAt: now,
        updatedBy: ctx.memberId
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'guidance_template_enable',
        objectType: 'guidanceTemplate',
        objectId: templateId,
        result: 'success',
        after: { typeId: template.typeId, version: template.version || 1 }
      });
      return { version: template.version || 1 };
    });
  },

  /** CR001-FR-004：停用模板；清空该类型启用索引，历史快照不受影响。 */
  'guidance.disableTemplate': async (store, ctx, args) => {
    const { templateId } = args || {};
    if (!templateId) fail(CODES.GEN_INVALID, 'templateId required');

    return store.runTransaction(async (tx) => {
      const template = await tx.get('guidanceTemplates', templateId);
      if (!template) fail(CODES.GUIDE_TEMPLATE_INVALID, 'template not found');
      if (template.status !== GUIDANCE_TEMPLATE_STATUS.ENABLED) {
        fail(CODES.GUIDE_BAD_STATE, 'template not enabled');
      }
      const now = new Date();
      await tx.update('guidanceTemplates', templateId, {
        status: GUIDANCE_TEMPLATE_STATUS.DISABLED,
        disabledAt: now,
        updatedBy: ctx.memberId
      });

      const enabled = await tx.get('guidanceEnabled', template.typeId);
      if (enabled && enabled.templateId === templateId) {
        await tx.setDoc('guidanceEnabled', template.typeId, {
          typeId: template.typeId,
          templateId: null,
          disabledAt: now,
          updatedBy: ctx.memberId
        });
      }

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'guidance_template_disable',
        objectType: 'guidanceTemplate',
        objectId: templateId,
        result: 'success',
        after: { typeId: template.typeId }
      });
      return {};
    });
  },

  /** CR001-FR-001: 负责人查看模板列表。 */
  'guidance.listTemplates': async (store, ctx, args) => {
    const filter = (args && args.filter) || {};
    const templates = await store.find('guidanceTemplates', filter);
    const out = templates
      .map((t) => cropDoc(ctx.roles, OBJECTS.GUIDANCE_TEMPLATE, t))
      .filter((t) => t != null);
    out.sort((a, b) => (a.name > b.name ? 1 : -1));
    return { templates: out };
  },

  /**
   * CR001-FR-015—018：任务详情读取指导与自查。
   * 负责人全量 + 成员自查；干事按任务访问资格查看快照与本人记录；行政仅匹配摘要。
   */
  'guidance.taskGuidance': async (store, ctx, args) => {
    const { taskId } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');

    const task = await store.get('tasks', taskId);
    if (!task) fail(CODES.GEN_INVALID, 'task not found');
    const activity = await store.get('activities', task.activityId);
    const snapshot = await store.get('taskGuidanceSnapshots', taskId);
    const roles = ctx.roles || [];
    const isDirector = roles.indexOf('image_director') >= 0;
    const hasOffice = roles.indexOf('admin_department') >= 0;
    const isOffice = !isDirector && hasOffice;
    const isStaff = roles.indexOf('image_staff') >= 0;

    const ownParticipants = await store.find('taskParticipants', {
      taskId,
      memberId: ctx.memberId
    });
    const participated = ownParticipants.length > 0;
    const openClaim =
      task.mode === TASK_MODE.OPEN_CLAIM && task.publishStatus === TASK_PUBLISH.PUBLISHED;

    if (!isDirector && !isOffice && !participated && !openClaim) {
      fail(CODES.AUTH_DENIED, 'no access to task guidance');
    }

    const active = ownParticipants.find((p) => p.state === PARTICIPANT_STATE.ACTIVE);
    const open = !!(
      activity &&
      activity.reviewStatus === ACTIVITY_REVIEW.ACCEPTED &&
      activity.closeStatus === ACTIVITY_CLOSE.OPEN
    );
    const published = task.publishStatus === TASK_PUBLISH.PUBLISHED;
    const taskEditable = open && published && task.status !== TASK_EXEC.DONE;
    const editable = !!(active && taskEditable);

    const [members, activeParts, pendingExits, taskSubs] = await Promise.all([
      store.find('members', {}),
      store.find('taskParticipants', { taskId, state: PARTICIPANT_STATE.ACTIVE }),
      store.find('exitRequests', { taskId, status: EXIT_STATUS.PENDING }),
      store.find('submissions', { taskId })
    ]);
    const memberMap = {};
    members.forEach((m) => {
      memberMap[m._id] = m.name || '';
    });
    const activeIds = Array.isArray(task.activeParticipantMemberIds)
      ? task.activeParticipantMemberIds
      : activeParts.map((p) => p.memberId);

    let latestReturnReason = '';
    if (task.status === TASK_EXEC.RETURNED) {
      const returnedFinals = (taskSubs || [])
        .filter((s) => s.submittedById && s.status === SUBMISSION_STATUS.RETURNED)
        .sort((a, b) => (b.version || 0) - (a.version || 0));
      const latestRet = returnedFinals[0];
      if (latestRet) {
        if (latestRet.reviewReason) {
          latestReturnReason = latestRet.reviewReason;
        } else if (isDirector) {
          const tr = await store.findOne('teacherReviews', { submissionId: latestRet._id });
          latestReturnReason = (tr && tr.basis) || '老师终审未通过，请结合意见修改后重新提交';
        } else {
          latestReturnReason = '老师终审未通过，请结合负责人意见修改后重新提交';
        }
      }
    }

    const owner = !!(active && task.deliverOwnerId === ctx.memberId);
    const hasPendingExit = (pendingExits || []).some((r) => r.memberId === ctx.memberId);
    const viewer = {
      isParticipant: !!active,
      isDeliverOwner: owner,
      canClaim:
        isStaff &&
        taskEditable &&
        task.mode === TASK_MODE.OPEN_CLAIM &&
        !active &&
        activeIds.length < task.quota,
      canRequestExit: isStaff && !!active && taskEditable && !hasPendingExit,
      canExecute: isStaff && !!active && taskEditable,
      canUpdateStatus: isStaff && owner && taskEditable,
      canFinalSubmit: isStaff && owner && taskEditable,
      canAssign: isDirector && taskEditable,
      canReviewExit: isDirector,
      pendingExitCount: isDirector ? (pendingExits || []).length : 0
    };

    const result = {
      applicable: isApplicable(task),
      readOnly: !editable,
      unconfigured: !snapshot && task.publishStatus === TASK_PUBLISH.PUBLISHED,
      task: cropDoc(ctx.roles, OBJECTS.TASK, task),
      activityName: activity ? activity.name || '' : '',
      activityTime: activity ? activity.time || '' : '',
      activityPlace: activity ? activity.place || '' : '',
      activityShootingFocus: activity ? activity.shootingFocus || '' : '',
      activityMediaRequirement: activity ? activity.mediaRequirement || '' : '',
      activityDeliverDeadline:
        (isDirector || hasOffice) && activity ? activity.deliverDeadline || '' : '',
      activityCloseStatus: activity
        ? activity.closeStatus || ACTIVITY_CLOSE.OPEN
        : ACTIVITY_CLOSE.OPEN,
      deliverOwnerName: task.deliverOwnerId ? memberMap[task.deliverOwnerId] || '' : '',
      activeCount: activeIds.length,
      participantNames: activeIds.map((id) => memberMap[id]).filter(Boolean),
      latestReturnReason,
      viewer,
      snapshot: snapshot ? cropDoc(ctx.roles, OBJECTS.GUIDANCE_SNAPSHOT, snapshot) : null
    };

    if (!isOffice) {
      const own = await store.get('taskCheckStates', checkStateId(taskId, ctx.memberId));
      result.myCheck = own
        ? { checks: own.checks || {}, updatedAt: own.updatedAt }
        : { checks: {} };
    }
    if (isDirector) {
      const checks = await store.find('taskCheckStates', { taskId });
      result.checks = checks
        .map((c) => cropDoc(ctx.roles, OBJECTS.TASK_CHECK, c))
        .filter((c) => c != null)
        .map((c) => ({
          ...c,
          memberName: memberMap[c.memberId] || ''
        }));
    }
    return result;
  },

  /** CR001-FR-016/017：成员修改本人自查；终态、代勾、无匹配均拒绝。 */
  'guidance.setCheck': async (store, ctx, args) => {
    const { taskId, itemId, checked } = args || {};
    if (!taskId) fail(CODES.GEN_INVALID, 'taskId required');
    if (!itemId) fail(CODES.GUIDE_ITEM_INVALID, 'itemId required');
    if (typeof checked !== 'boolean') fail(CODES.GEN_INVALID, 'checked must be boolean');

    const participantPreview =
      (await store.get('taskParticipants', participantId(taskId, ctx.memberId))) ||
      (await store.findOne('taskParticipants', {
        taskId,
        memberId: ctx.memberId,
        state: PARTICIPANT_STATE.ACTIVE
      }));

    await store.runTransaction(async (tx) => {
      const task = await tx.get('tasks', taskId);
      if (!task) fail(CODES.GEN_INVALID, 'task not found');
      const activity = await tx.get('activities', task.activityId);
      if (!activity) fail(CODES.GEN_INVALID, 'activity not found');
      if (
        task.publishStatus !== TASK_PUBLISH.PUBLISHED ||
        task.status === TASK_EXEC.DONE ||
        activity.reviewStatus !== ACTIVITY_REVIEW.ACCEPTED ||
        activity.closeStatus !== ACTIVITY_CLOSE.OPEN
      ) {
        fail(CODES.GUIDE_BAD_STATE, 'task not editable for check');
      }

      let participant = null;
      if (participantPreview) {
        const fresh = await tx.get('taskParticipants', participantPreview._id);
        if (
          fresh &&
          fresh.state === PARTICIPANT_STATE.ACTIVE &&
          fresh.memberId === ctx.memberId &&
          fresh.taskId === taskId
        ) {
          participant = fresh;
        }
      }
      if (!participant) fail(CODES.GUIDE_BAD_STATE, 'not active participant');

      const snapshot = await tx.get('taskGuidanceSnapshots', taskId);
      if (!snapshot || !snapshot.matched) fail(CODES.GUIDE_NOT_MATCHED, 'no matched guidance');
      const item = (snapshot.checklistItems || []).find((c) => c.itemId === itemId);
      if (!item) fail(CODES.GUIDE_ITEM_INVALID, 'item not in snapshot');

      const id = checkStateId(taskId, ctx.memberId);
      const existing = await tx.get('taskCheckStates', id);
      const checks = Object.assign({}, (existing && existing.checks) || {});
      if (checked) checks[itemId] = true;
      else delete checks[itemId];

      const now = new Date();
      const history = ((existing && existing.history) || []).slice(-49);
      history.push({ itemId, checked, at: now });

      await tx.setDoc('taskCheckStates', id, {
        taskId,
        memberId: ctx.memberId,
        snapshotTaskId: taskId,
        checks,
        history
      });

      await writeAudit(tx, {
        actorId: ctx.memberId,
        roleAtOp: ctx.roles,
        type: 'guidance_check_update',
        objectType: 'taskCheck',
        objectId: id,
        result: 'success',
        after: { taskId, itemId, checked }
      });
    });
    return {};
  }
};

module.exports = { actions, normalizeFrames, assertEnabledReady };
