const session = require('../../utils/session');
const taskSvc = require('../../services/task');
const activitySvc = require('../../services/activity');
const claimSvc = require('../../services/claim');
const memberSvc = require('../../services/member');
const guidanceSvc = require('../../services/guidance');
const supplementSvc = require('../../services/supplement');
const { callFunction } = require('../../services/cloud');
const { planSaveAndPublish } = require('../../utils/publish-confirm');

const PUBLISH_LABELS = { draft: '草稿', published: '已发布', removed_from_scope: '已移出' };
const STATUS_LABELS = {
  pending_arrange: '待安排',
  pending_exec: '待执行',
  executing: '执行中',
  pending_review: '待负责人审核',
  director_review: '负责人初审中',
  teacher_review_pending: '待老师终审',
  done: '已完成',
  returned: '已退回'
};
const CATEGORY_LABELS = {
  photo: '摄影',
  video: '摄像',
  editing: '剪辑',
  composite: '整体小组'
};
const DELIVERABLE_OPTIONS = [
  { value: 'photo', label: '照片' },
  { value: 'raw_video', label: '原始视频' },
  { value: 'edited_video', label: '剪辑成片' }
];
const DELIVERABLE_LABELS = {
  photo: '照片',
  raw_video: '原始视频',
  edited_video: '剪辑成片'
};
const CATEGORY_DEFAULT_DELIVERABLES = {
  photo: ['photo'],
  video: ['raw_video'],
  editing: ['edited_video'],
  composite: ['photo', 'raw_video']
};
const CATEGORIES = [
  { value: 'photo', label: '摄影' },
  { value: 'video', label: '摄像' },
  { value: 'editing', label: '剪辑' },
  { value: 'composite', label: '整体小组' }
];
const MODES = [
  { value: 'assigned', label: '直接分派' },
  { value: 'open_claim', label: '开放认领' }
];

function buildDeliverableOptions(selectedList) {
  const selected = Array.isArray(selectedList) ? selectedList : [];
  return DELIVERABLE_OPTIONS.map((opt) => ({
    ...opt,
    checked: selected.indexOf(opt.value) >= 0
  }));
}

function parseDeliverablesText(text) {
  return String(text || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function decorateTask(t) {
  const activeCount =
    typeof t.activeCount === 'number'
      ? t.activeCount
      : Array.isArray(t.activeParticipantMemberIds)
        ? t.activeParticipantMemberIds.length
        : 0;
  const quota = t.quota || 1;
  const quotaPercent = Math.min(100, Math.round((activeCount / quota) * 100));
  const deliverableText = (t.deliverables || []).map((d) => DELIVERABLE_LABELS[d] || d).join('、');
  return {
    ...t,
    publishLabel: PUBLISH_LABELS[t.publishStatus] || t.publishStatus,
    statusLabel: STATUS_LABELS[t.status] || t.status || '',
    categoryLabel: CATEGORY_LABELS[t.category] || t.category,
    modeLabel: t.mode === 'open_claim' ? '开放认领' : t.mode === 'assigned' ? '直接分派' : t.mode,
    deliverableText,
    activeCount,
    quotaPercent,
    quotaFull: activeCount >= quota
  };
}

function computeStaffView(tasks, staffFilter, staffKeyword) {
  const kw = (staffKeyword || '').trim().toLowerCase();
  const counts = { all: tasks.length, claimable: 0, mine: 0, ended: 0 };
  tasks.forEach((t) => {
    const isEnded =
      t.status === 'done' || t.activityStatus === 'closed' || t.activityStatus === 'cancelled';
    if (t.viewer && t.viewer.canClaim) counts.claimable += 1;
    if (t.viewer && t.viewer.isParticipant) counts.mine += 1;
    if (isEnded) counts.ended += 1;
  });
  const list = tasks.filter((t) => {
    const isEnded =
      t.status === 'done' || t.activityStatus === 'closed' || t.activityStatus === 'cancelled';
    if (staffFilter === 'claimable' && !(t.viewer && t.viewer.canClaim)) return false;
    if (staffFilter === 'mine' && !(t.viewer && t.viewer.isParticipant)) return false;
    if (staffFilter === 'ended' && !isEnded) return false;
    if (!kw) return true;
    return [t.name, t.activityName, t.categoryLabel, t.deliverableText].some(
      (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
    );
  });
  return { staffFilterCounts: counts, staffFilteredTasks: list };
}

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写完整信息',
    ACT_NOT_ACCEPTED: '该活动尚未被承接',
    ACT_NOT_EDITABLE: '当前状态不可编辑',
    ACT_BAD_STATE: '当前状态不可操作',
    TASK_BAD_STATE: '任务状态不允许该操作',
    TASK_NOT_OPEN: '该任务不是开放认领',
    CLAIM_NO_QUOTA: '名额已满',
    CLAIM_DUP: '您已认领该任务',
    CLAIM_ALREADY_PENDING: '已有待审批的退出申请',
    CLAIM_ENDED: '该退出申请已结束',
    GUIDE_BAD_STATE: '所选模板已停用或变更，请重新选择',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

// wx.showModal 的 Promise 包装；调用失败按取消处理（不写入）。
function confirmModal(options) {
  return new Promise((resolve) => {
    wx.showModal(
      Object.assign({}, options, {
        success: (r) => resolve(!!(r && r.confirm)),
        fail: () => resolve(false)
      })
    );
  });
}

function currentActivity(data) {
  return data.activities[data.activityIndex];
}

/** F4：草稿复用键——活动与表单内容完全一致才视为同一次「保存并发布」的重试。 */
function draftKey(built) {
  return JSON.stringify([built.activity._id, built.payload]);
}

// F4（PM 11-03）：重试记忆存本地，离开页面（含页面被销毁、重进小程序）后仍可复用同一份草稿。
const RETRY_STORAGE_KEY = 'tasks.retryDraft';

function readRetryMemory(memberId) {
  try {
    const v = wx.getStorageSync(RETRY_STORAGE_KEY);
    return v && v.memberId && v.memberId === memberId && v.key && v.taskId
      ? { key: v.key, taskId: v.taskId }
      : null;
  } catch (e) {
    return null;
  }
}

function writeRetryMemory(memberId, retry) {
  try {
    if (retry && memberId) wx.setStorageSync(RETRY_STORAGE_KEY, { memberId, ...retry });
    else wx.removeStorageSync(RETRY_STORAGE_KEY);
  } catch (e) {
    // 本地存储失败不影响主流程
  }
}

Page(
  session.withGuard('viewTasks', {
    data: {
      loading: false,
      saving: false,
      sheetSubmitting: false,
      activities: [],
      activityIndex: -1,
      activityCards: [],
      workspaceOpen: false,
      activityTasks: [],
      activityPendingExitCount: 0,
      tasks: [],
      staffFilter: 'all',
      staffKeyword: '',
      staffFilterCounts: { all: 0, claimable: 0, mine: 0, ended: 0 },
      staffFilteredTasks: [],
      staffMembers: [],
      guidanceChoices: [],
      guidanceIndex: 0,
      guidanceLabel: '',
      guidanceSaving: false,
      selectedActivity: null,
      categories: CATEGORIES,
      modes: MODES,
      // 创建/编辑草稿任务表单（默认开放认领，干事发布后即可报名）
      taskFormOpen: false,
      editingTaskId: '',
      name: '',
      categoryIndex: 0,
      deliverables: 'photo',
      deliverableOptions: buildDeliverableOptions(['photo']),
      deliverablesManual: false,
      modeIndex: 1,
      quota: '1',

      // 直接分派底部抽屉（无 6 人上限）
      assignSheetOpen: false,
      assignTaskId: '',
      assignTaskName: '',
      assignKeyword: '',
      assignCandidates: [],
      assignFilteredCandidates: [],
      assignSelectedId: '',
      assignAsOwner: true,

      // 移出成员底部抽屉
      removeSheetOpen: false,
      removeTaskId: '',
      removeTaskName: '',
      removeCandidates: [],
      removeSelectedId: '',
      removeDeliverOwnerId: '',
      removingIsOwner: false,
      newOwnerCandidates: [],
      newDeliverOwnerId: '',
      removeReason: '',

      // 审批退出底部抽屉
      exitSheetOpen: false,
      exitSheetLoading: false,
      exitTaskName: '',
      exitRequests: [],
      rejectingExitId: '',
      rejectExitReason: ''
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    applyStaffView(tasks, filterArg, keywordArg) {
      const staffFilter = filterArg !== undefined ? filterArg : this.data.staffFilter;
      const staffKeyword = keywordArg !== undefined ? keywordArg : this.data.staffKeyword;
      const { staffFilterCounts, staffFilteredTasks } = computeStaffView(
        tasks,
        staffFilter,
        staffKeyword
      );
      this.setData({ staffFilter, staffKeyword, staffFilterCounts, staffFilteredTasks });
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await taskSvc.listTasks();
        const tasks = (res.tasks || []).map(decorateTask);
        let activities = [];
        let staffMembers = [];
        let guidanceChoices = [{ _id: null, label: '不使用拍摄模板' }];
        if (this.data.capabilities.manageTasks) {
          const [acts, members, types, templates] = await Promise.all([
            activitySvc.listActivities(),
            memberSvc.listMembers(),
            guidanceSvc.listTypes(),
            guidanceSvc.listTemplates()
          ]);
          activities = (acts.activities || []).filter(
            (a) =>
              a.closeStatus === 'open' &&
              (a.reviewStatus === 'accepted' ||
                (a.type === 'supplement' && a.reviewStatus === 'pending_review'))
          );
          staffMembers = (members.members || []).filter(
            (m) => m.status === 'active' && (m.roles || []).indexOf('image_staff') >= 0
          );
          guidanceChoices = guidanceChoices.concat(
            (templates.templates || [])
              .filter(
                (t) =>
                  t.status === 'enabled' &&
                  (types.types || []).some(
                    (type) => type._id === t.typeId && type.status === 'active'
                  )
              )
              .map((t) => ({
                _id: t._id,
                label:
                  ((types.types || []).find((type) => type._id === t.typeId) || {}).name +
                  ' · ' +
                  t.name
              }))
          );
        }
        const app = getApp();
        const targetId =
          app.globalData.pendingTaskActivityId ||
          (this.data.selectedActivity && this.data.selectedActivity._id);
        delete app.globalData.pendingTaskActivityId;
        const activityIndex = activities.findIndex((a) => a._id === targetId);
        // 任务工作台按活动分块：每块展示任务数量与发布进度，点击进入对应活动。
        const tasksByActivity = {};
        tasks.forEach((t) => {
          const list = tasksByActivity[t.activityId] || (tasksByActivity[t.activityId] = []);
          list.push(t);
        });
        const activityCards = activities.map((a) => {
          const list = tasksByActivity[a._id] || [];
          const pendingExitCount = list.reduce((sum, t) => sum + (t.pendingExitCount || 0), 0);
          return {
            ...a,
            taskCount: list.length,
            draftCount: list.filter((t) => t.publishStatus === 'draft').length,
            publishedCount: list.filter((t) => t.publishStatus === 'published').length,
            pendingExitCount
          };
        });
        this.setData({
          activities,
          activityCards,
          tasks,
          staffMembers,
          guidanceChoices,
          activityIndex,
          workspaceOpen: activityIndex >= 0
        });
        this.applyStaffView(tasks);
        if (activityIndex >= 0) this.selectActivity(activityIndex);
        else {
          this.setData({
            selectedActivity: null,
            activityTasks: [],
            activityPendingExitCount: 0
          });
        }
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onStaffFilterChange(e) {
      const filter = e.currentTarget.dataset.filter || 'all';
      this.applyStaffView(this.data.tasks, filter, this.data.staffKeyword);
    },

    onStaffSearchInput(e) {
      this.applyStaffView(this.data.tasks, this.data.staffFilter, e.detail.value || '');
    },

    onClearStaffSearch() {
      this.applyStaffView(this.data.tasks, this.data.staffFilter, '');
    },

    selectActivity(index) {
      const activity = this.data.activities[index] || null;
      const selectedId = activity && activity.guidanceTemplateId;
      const choiceIndex = this.data.guidanceChoices.findIndex(
        (t) => t._id === (selectedId || null)
      );
      const legacyLabel =
        activity && activity.guidanceTypeId && !selectedId
          ? '沿用原活动类型匹配；可在此重新选择'
          : '';
      const activityTasks = activity
        ? this.data.tasks.filter((t) => t.activityId === activity._id)
        : [];
      const activityPendingExitCount = activityTasks.reduce(
        (sum, t) => sum + (t.pendingExitCount || 0),
        0
      );
      this.setData({
        activityIndex: index,
        selectedActivity: activity,
        activityTasks,
        activityPendingExitCount,
        workspaceOpen: !!activity,
        guidanceIndex: choiceIndex < 0 ? 0 : choiceIndex,
        guidanceLabel:
          choiceIndex < 0
            ? '原选模板已失效，请重新选择'
            : legacyLabel || this.data.guidanceChoices[choiceIndex].label
      });
    },

    onOpenActivity(e) {
      const id = e.currentTarget.dataset.id;
      const index = this.data.activities.findIndex((a) => a._id === id);
      if (index >= 0) this.selectActivity(index);
    },

    onBackToActivities() {
      this.resetForm();
      this.setData({
        workspaceOpen: false,
        selectedActivity: null,
        activityTasks: [],
        activityPendingExitCount: 0,
        activityIndex: -1
      });
    },

    onPickActivity(e) {
      this.selectActivity(Number(e.detail.value));
    },

    async onPickGuidance(e) {
      const activity = currentActivity(this.data);
      const choice = this.data.guidanceChoices[Number(e.detail.value)];
      if (!activity || !choice || this.data.guidanceSaving) return;
      this.setData({ guidanceSaving: true });
      try {
        const patch = await callFunction('activity', 'activity.selectGuidanceTemplate', {
          activityId: activity._id,
          templateId: choice._id
        });
        const activities = this.data.activities.map((a) =>
          a._id === activity._id ? { ...a, ...patch } : a
        );
        this.setData({ activities });
        this.selectActivity(this.data.activityIndex);
        wx.showToast({ title: '模板选择已保存', icon: 'success' });
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ guidanceSaving: false });
      }
    },

    onPickCategory(e) {
      const categoryIndex = Number(e.detail.value);
      const patch = { categoryIndex };
      if (!this.data.deliverablesManual) {
        const cat = CATEGORIES[categoryIndex] ? CATEGORIES[categoryIndex].value : 'photo';
        const defaults = CATEGORY_DEFAULT_DELIVERABLES[cat] || ['photo'];
        patch.deliverables = defaults.join(',');
        patch.deliverableOptions = buildDeliverableOptions(defaults);
      }
      this.setData(patch);
    },

    onToggleDeliverable(e) {
      const val = e.currentTarget.dataset.value;
      const current = parseDeliverablesText(this.data.deliverables);
      const next =
        current.indexOf(val) >= 0 ? current.filter((x) => x !== val) : current.concat(val);
      this.setData({
        deliverables: next.join(','),
        deliverableOptions: buildDeliverableOptions(next),
        deliverablesManual: true
      });
    },

    onPickMode(e) {
      this.setData({ modeIndex: Number(e.detail.value) });
    },

    onInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value });
    },

    resetForm() {
      this.setRetryDraft(null);
      this.setData({
        taskFormOpen: false,
        editingTaskId: '',
        name: '',
        categoryIndex: 0,
        deliverables: 'photo',
        deliverableOptions: buildDeliverableOptions(['photo']),
        deliverablesManual: false,
        modeIndex: 1,
        quota: '1'
      });
    },

    onOpenTaskForm() {
      if (this.data.saving) return;
      this.resetForm();
      this.setData({ taskFormOpen: true });
    },

    onCloseTaskForm() {
      if (this.data.saving) return;
      this.resetForm();
    },

    /** F4：记录/清除重试记忆（内存 + 本地存储）。 */
    setRetryDraft(retry) {
      this.retryDraft = retry;
      this.retryMemberId = this.data.currentMemberId;
      writeRetryMemory(this.data.currentMemberId, retry);
    },

    /** F4：当前重试记忆；页面重建后从本地存储恢复。 */
    currentRetry() {
      const memberId = this.data.currentMemberId;
      if (this.retryDraft === undefined || this.retryMemberId !== memberId) {
        this.retryDraft = readRetryMemory(memberId);
        this.retryMemberId = memberId;
      }
      return this.retryDraft;
    },

    /** F4：上次发布失败留下、仍是草稿的任务（不论表单是否改动），否则 null。 */
    pendingRetryDraft(built) {
      const r = this.currentRetry();
      if (!r) return null;
      const t = (this.data.tasks || []).find((x) => x._id === r.taskId);
      return t && t.publishStatus === 'draft' && t.activityId === built.activity._id ? t : null;
    },

    /** F4：返回可复用的上次草稿（同一活动、表单内容未变、仍在本页任务列表中），否则 null。 */
    reusableDraft(built) {
      const r = this.currentRetry();
      if (!r || r.key !== draftKey(built)) return null;
      return (this.data.tasks || []).find((t) => t._id === r.taskId) || null;
    },

    buildPayload() {
      const d = this.data;
      const act = currentActivity(d);
      if (!act) {
        wx.showToast({ title: '请先在活动列表选择一个活动', icon: 'none' });
        return null;
      }
      if (!d.name || !String(d.name).trim()) {
        wx.showToast({ title: '请填写任务名', icon: 'none' });
        return null;
      }
      const deliverables = parseDeliverablesText(d.deliverables);
      if (!deliverables.length) {
        wx.showToast({ title: '请至少选择一项交付物', icon: 'none' });
        return null;
      }
      const quota = Number(d.quota);
      if (!Number.isInteger(quota) || quota < 1) {
        wx.showToast({ title: '名额至少为 1', icon: 'none' });
        return null;
      }
      return {
        activity: act,
        pendingSupplement: act.type === 'supplement' && act.reviewStatus === 'pending_review',
        payload: {
          activityId: act._id,
          name: String(d.name).trim(),
          category: CATEGORIES[d.categoryIndex].value,
          deliverables,
          mode: MODES[d.modeIndex].value,
          quota
        }
      };
    },

    onEditDraft(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const categoryIndex = Math.max(
        0,
        CATEGORIES.findIndex((c) => c.value === t.category)
      );
      const modeIndex = Math.max(
        0,
        MODES.findIndex((m) => m.value === t.mode)
      );
      const delivs = Array.isArray(t.deliverables) ? t.deliverables : [];
      this.setData({
        taskFormOpen: true,
        editingTaskId: taskId,
        name: t.name || '',
        categoryIndex,
        modeIndex,
        quota: String(t.quota || 1),
        deliverables: delivs.join(','),
        deliverableOptions: buildDeliverableOptions(delivs),
        deliverablesManual: true
      });
    },

    onCancelEditDraft() {
      this.resetForm();
    },

    async onSaveDraftEdit() {
      if (this.data.saving || !this.data.editingTaskId) return;
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      try {
        await taskSvc.updateDraft(this.data.editingTaskId, built.payload);
        wx.showToast({ title: '草稿已更新', icon: 'success' });
        this.resetForm();
        await this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    async onDeleteDraft(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const ok = await confirmModal({
        title: '删除草稿',
        content: '确认删除草稿任务「' + t.name + '」？删除后不可恢复。',
        confirmText: '删除',
        cancelText: '取消'
      });
      if (!ok) return;
      try {
        await taskSvc.deleteDraft(taskId);
        if (this.data.editingTaskId === taskId) this.resetForm();
        wx.showToast({ title: '已删除草稿', icon: 'success' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      }
    },

    async onSave() {
      if (this.data.saving) return; // 防止连点重复创建
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      try {
        let title = '已保存任务草稿';
        if (built.pendingSupplement) {
          await supplementSvc.acceptSupplement(built.activity._id, built.payload);
          title = '已承接并发布补充任务';
        } else {
          // F4：「保存并发布」失败后已留下同内容草稿时，「仅保存草稿」直接复用，不再新建。
          const reuse = this.reusableDraft(built);
          if (!reuse) await taskSvc.createTask(built.payload);
          else if (reuse.publishStatus !== 'draft') title = '该任务已发布';
        }
        wx.showToast({ title, icon: 'success' });
        this.resetForm();
        await this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    // 承接活动后填完拍摄信息直接发布：创建任务并立即发布该活动的全部草稿。
    async onSaveAndPublish() {
      if (this.data.saving) return; // 防止连点重复创建
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      let created = null;
      try {
        if (built.pendingSupplement) {
          await supplementSvc.acceptSupplement(built.activity._id, built.payload);
          wx.showToast({ title: '已承接并发布补充任务', icon: 'success' });
        } else {
          const reuse = this.reusableDraft(built);
          if (reuse && reuse.publishStatus !== 'draft') {
            this.setRetryDraft(null);
            wx.showToast({ title: '该任务已发布', icon: 'success' });
            this.resetForm();
            await this.load();
            return;
          }
          const stale = reuse ? null : this.pendingRetryDraft(built);
          if (stale) {
            const goOn = await confirmModal({
              title: '表单已改动',
              content:
                '上次发布失败的任务「' +
                stale.name +
                '」已存为草稿，暂不支持修改草稿内容。继续将按当前表单新建「' +
                built.payload.name +
                '」并发布；「' +
                stale.name +
                '」不随本次发布，保留为草稿。',
              confirmText: '继续',
              cancelText: '取消'
            });
            if (!goOn) return;
          }
          const skipId = reuse ? reuse._id : stale ? stale._id : null;
          const others = skipId ? this.data.tasks.filter((t) => t._id !== skipId) : this.data.tasks;
          const plan = planSaveAndPublish(built.activity, others, built.payload.name, undefined, {
            reusedDraft: !!reuse
          });
          if (plan.needConfirm) {
            const ok = await confirmModal({
              title: '确认一并发布',
              content: plan.content,
              confirmText: '发布',
              cancelText: '取消'
            });
            if (!ok) return;
          }
          created = reuse ? { taskId: reuse._id } : await taskSvc.createTask(built.payload);
          this.setRetryDraft({ key: draftKey(built), taskId: created.taskId });
          if (built.activity.firstPublishedAt) {
            await taskSvc.changeScope(
              built.activity._id,
              [created.taskId],
              [],
              '新增任务并直接发布'
            );
          } else {
            await taskSvc.publishFirstFullSet(
              built.activity._id,
              plan.draftIds.concat(created.taskId)
            );
          }
          wx.showToast({ title: '已创建并发布', icon: 'success' });
        }
        this.resetForm();
        await this.load();
      } catch (e) {
        if (created) {
          wx.showToast({
            title: '任务已存为草稿，发布失败：' + friendly(e.code) + '，可直接重试',
            icon: 'none'
          });
          await this.load();
        } else {
          wx.showToast({ title: friendly(e.code), icon: 'none' });
        }
      } finally {
        this.setData({ saving: false });
      }
    },

    // 首次完整发布：一次性发布选中活动的全部草稿任务（CLOSE-004）。
    async onPublishAll() {
      const d = this.data;
      const act = currentActivity(d);
      if (!act) {
        wx.showToast({ title: '请选择已承接活动', icon: 'none' });
        return;
      }
      const draftIds = d.tasks
        .filter((t) => t.activityId === act._id && t.publishStatus === 'draft')
        .map((t) => t._id);
      if (!draftIds.length) {
        wx.showToast({ title: '该活动没有草稿任务', icon: 'none' });
        return;
      }
      try {
        await taskSvc.publishFirstFullSet(act._id, draftIds);
        wx.showToast({ title: '已首次完整发布', icon: 'success' });
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      }
    },

    // 范围新增：活动已首次发布后，将单个草稿任务纳入范围（changeScope added）。
    onAddToScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '纳入范围',
        content: '把「' + t.name + '」纳入必要范围，整体生效',
        editable: true,
        placeholderText: '请填写变更原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await taskSvc.changeScope(t.activityId, [taskId], [], reason);
            wx.showToast({ title: '已纳入范围', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 范围移除：将已发布任务移出范围（changeScope removed），历史不删。
    onRemoveScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '移出范围',
        content: '把「' + t.name + '」移出必要范围，历史保留',
        editable: true,
        placeholderText: '请填写变更原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await taskSvc.changeScope(t.activityId, [], [taskId], reason);
            wx.showToast({ title: '已移出范围', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 直接分派底部抽屉（替代 6 人上限的 ActionSheet）
    onAssign(e) {
      const taskId = e.currentTarget.dataset.id;
      const staff = this.data.staffMembers || [];
      if (!staff.length) {
        wx.showToast({ title: '暂无可分派的干事', icon: 'none' });
        return;
      }
      const t = this.data.tasks.find((x) => x._id === taskId);
      const activeIds = (t && t.activeParticipants ? t.activeParticipants : []).map(
        (p) => p.memberId
      );
      const assignCandidates = staff.map((m) => ({
        _id: m._id,
        name: m.name || '',
        initial: (m.name || '?').slice(0, 1),
        alreadyIn: activeIds.indexOf(m._id) >= 0
      }));
      this.setData({
        assignSheetOpen: true,
        assignTaskId: taskId,
        assignTaskName: t ? t.name : '',
        assignKeyword: '',
        assignCandidates,
        assignFilteredCandidates: assignCandidates,
        assignSelectedId: '',
        assignAsOwner: !(t && t.deliverOwnerId)
      });
    },

    onCloseAssign() {
      this.setData({ assignSheetOpen: false, assignSelectedId: '', assignKeyword: '' });
    },

    onAssignSearch(e) {
      const kw = (e.detail.value || '').trim().toLowerCase();
      const filtered = kw
        ? this.data.assignCandidates.filter((m) => m.name.toLowerCase().indexOf(kw) >= 0)
        : this.data.assignCandidates;
      this.setData({ assignKeyword: e.detail.value || '', assignFilteredCandidates: filtered });
    },

    onPickAssignMember(e) {
      const id = e.currentTarget.dataset.id;
      const target = this.data.assignCandidates.find((m) => m._id === id);
      if (!target || target.alreadyIn) return;
      this.setData({ assignSelectedId: id });
    },

    onToggleAssignOwner() {
      this.setData({ assignAsOwner: !this.data.assignAsOwner });
    },

    async onConfirmAssign() {
      if (this.data.sheetSubmitting) return;
      const { assignTaskId, assignSelectedId, assignAsOwner } = this.data;
      if (!assignSelectedId) {
        wx.showToast({ title: '请选择要分派的干事', icon: 'none' });
        return;
      }
      this.setData({ sheetSubmitting: true });
      try {
        await taskSvc.assignParticipant(assignTaskId, assignSelectedId, assignAsOwner);
        wx.showToast({ title: '已分派', icon: 'success' });
        this.onCloseAssign();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    // 移出成员底部抽屉：仅列当前任务的实际在岗参与者
    onRemoveMember(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      const participants = (t && t.activeParticipants) || [];
      if (!participants.length) {
        wx.showToast({ title: '当前任务暂无在岗成员', icon: 'none' });
        return;
      }
      const ownerId = (t && t.deliverOwnerId) || '';
      const removeCandidates = participants.map((p) => ({
        ...p,
        initial: (p.name || '?').slice(0, 1),
        isOwner: p.memberId === ownerId
      }));
      const firstId = removeCandidates.length === 1 ? removeCandidates[0].memberId : '';
      const removingIsOwner = firstId === ownerId;
      const newOwnerCandidates = removingIsOwner
        ? removeCandidates.filter((p) => p.memberId !== firstId)
        : [];
      this.setData({
        removeSheetOpen: true,
        removeTaskId: taskId,
        removeTaskName: t ? t.name : '',
        removeCandidates,
        removeSelectedId: firstId,
        removeDeliverOwnerId: ownerId,
        removingIsOwner,
        newOwnerCandidates,
        newDeliverOwnerId: '',
        removeReason: ''
      });
    },

    onCloseRemove() {
      this.setData({ removeSheetOpen: false, removeSelectedId: '', removeReason: '' });
    },

    onPickRemoveMember(e) {
      const id = e.currentTarget.dataset.id;
      const removingIsOwner = id === this.data.removeDeliverOwnerId;
      const newOwnerCandidates = removingIsOwner
        ? this.data.removeCandidates.filter((p) => p.memberId !== id)
        : [];
      this.setData({
        removeSelectedId: id,
        removingIsOwner,
        newOwnerCandidates,
        newDeliverOwnerId: ''
      });
    },

    onPickNewOwner(e) {
      const id = e.currentTarget.dataset.id;
      this.setData({
        newDeliverOwnerId: this.data.newDeliverOwnerId === id ? '' : id
      });
    },

    onRemoveReasonInput(e) {
      this.setData({ removeReason: e.detail.value });
    },

    async onConfirmRemove() {
      if (this.data.sheetSubmitting) return;
      const { removeTaskId, removeSelectedId, newDeliverOwnerId, removeReason } = this.data;
      if (!removeSelectedId) {
        wx.showToast({ title: '请选择要移出的成员', icon: 'none' });
        return;
      }
      const reason = (removeReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写调整原因', icon: 'none' });
        return;
      }
      this.setData({ sheetSubmitting: true });
      try {
        const opts = { removeMemberId: removeSelectedId, reason };
        if (newDeliverOwnerId) opts.newDeliverOwnerId = newDeliverOwnerId;
        await taskSvc.adjustParticipant(removeTaskId, opts);
        wx.showToast({ title: '已移出成员', icon: 'success' });
        this.onCloseRemove();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    goDelivery() {
      wx.navigateTo({ url: '/pages/delivery/delivery' });
    },

    goGuidance() {
      wx.navigateTo({ url: '/pages/guidance/guidance' });
    },

    goTaskDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (!id) return;
      wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + id });
    },

    // 认领开放任务：先到先得，名额在云端事务内分配（CL-017、NFR-003）。
    onClaim(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      const that = this;
      wx.showModal({
        title: '认领任务',
        content: '确认认领「' + t.name + '」？先到先得，名额有限',
        success: async (r) => {
          if (!r.confirm) return;
          try {
            await claimSvc.claimTask(taskId);
            wx.showToast({ title: '认领成功', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 申请退出：占用名额直到审批决定（TASK-007、CL-003）。
    onRequestExit(e) {
      const taskId = e.currentTarget.dataset.id;
      const that = this;
      wx.showModal({
        title: '申请退出',
        editable: true,
        placeholderText: '请填写退出原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写原因', icon: 'none' });
            return;
          }
          try {
            await claimSvc.requestExit(taskId, reason);
            wx.showToast({ title: '已提交退出申请', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 退出审批底部抽屉（展示成员姓名与退出原因，无 6 条上限）
    async onReviewExit(e) {
      const taskId =
        (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || '';
      const task = taskId ? this.data.tasks.find((x) => x._id === taskId) : null;
      this.setData({
        exitSheetOpen: true,
        exitSheetLoading: true,
        exitTaskName: task ? task.name : '待审批退出申请',
        exitRequests: [],
        rejectingExitId: '',
        rejectExitReason: ''
      });
      try {
        const res = await claimSvc.listExitRequests({ status: 'pending' });
        let list = res.exitRequests || [];
        if (taskId) {
          const scoped = list.filter((r) => r.taskId === taskId);
          if (scoped.length) list = scoped;
        }
        this.setData({ exitRequests: list });
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ exitSheetLoading: false });
      }
    },

    onCloseExitSheet() {
      this.setData({
        exitSheetOpen: false,
        exitRequests: [],
        rejectingExitId: '',
        rejectExitReason: ''
      });
    },

    async onApproveExit(e) {
      if (this.data.sheetSubmitting) return;
      const id = e.currentTarget.dataset.id;
      const ok = await confirmModal({
        title: '确认批准退出',
        content: '批准后名额将释放一次，可补员。',
        confirmText: '批准',
        cancelText: '取消'
      });
      if (!ok) return;
      this.setData({ sheetSubmitting: true });
      try {
        await claimSvc.reviewExit(id, 'approved', '');
        wx.showToast({ title: '已批准退出', icon: 'success' });
        const remain = this.data.exitRequests.filter((r) => r._id !== id);
        this.setData({ exitRequests: remain });
        if (!remain.length) this.onCloseExitSheet();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    onStartRejectExit(e) {
      const id = e.currentTarget.dataset.id;
      this.setData({ rejectingExitId: id, rejectExitReason: '' });
    },

    onCancelRejectExit() {
      this.setData({ rejectingExitId: '', rejectExitReason: '' });
    },

    onRejectExitReasonInput(e) {
      this.setData({ rejectExitReason: e.detail.value });
    },

    async onConfirmRejectExit() {
      if (this.data.sheetSubmitting) return;
      const id = this.data.rejectingExitId;
      const reason = (this.data.rejectExitReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写拒绝原因', icon: 'none' });
        return;
      }
      this.setData({ sheetSubmitting: true });
      try {
        await claimSvc.reviewExit(id, 'rejected', reason);
        wx.showToast({ title: '已拒绝退出', icon: 'success' });
        const remain = this.data.exitRequests.filter((r) => r._id !== id);
        this.setData({ exitRequests: remain, rejectingExitId: '', rejectExitReason: '' });
        if (!remain.length) this.onCloseExitSheet();
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    }
  })
);
