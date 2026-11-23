const session = require('../../utils/session');
const taskSvc = require('../../services/task');
const activitySvc = require('../../services/activity');
const claimSvc = require('../../services/claim');
const memberSvc = require('../../services/member');
const guidanceSvc = require('../../services/guidance');
const supplementSvc = require('../../services/supplement');
const { callFunction } = require('../../services/cloud');
const { planSaveAndPublish } = require('../../utils/publish-confirm');
const schedule = require('../../utils/schedule');
const subscribe = require('../../utils/subscribe');
const haptics = require('../../utils/haptics');
const workflowKit = require('../../utils/workflow-kit');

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
const SCOPE_PRESETS = ['活动需求新增拍摄任务', '现场机位与分工调整', '任务合并或取消执行'];
const EXIT_APPLY_PRESETS = ['与课程或考试时间冲突', '突发身体不适需请假', '器材或档期冲突需换人'];
const CAL_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const PRESET_PACKS = workflowKit.TASK_PRESET_PACKS.map((p) => ({
  ...p,
  tags: p.tasks.map(
    (t) => t.name + ' · ' + (CATEGORY_LABELS[t.category] || t.category) + ' ' + t.quota + '人'
  )
}));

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
  const parsed = schedule.parseDateTime(t.activityTime);
  return {
    ...t,
    publishLabel: PUBLISH_LABELS[t.publishStatus] || t.publishStatus,
    statusLabel: STATUS_LABELS[t.status] || t.status || '',
    categoryLabel: CATEGORY_LABELS[t.category] || t.category,
    modeLabel: t.mode === 'open_claim' ? '开放认领' : t.mode === 'assigned' ? '直接分派' : t.mode,
    deliverableText,
    activeCount,
    quotaPercent,
    quotaFull: activeCount >= quota,
    dateKey: parsed ? parsed.dateKey : '',
    dateMonth: parsed ? parsed.monthShort : '待定',
    dateDay: parsed ? parsed.dayText : '--',
    dateRel: parsed ? parsed.relativeLabel || parsed.weekday : '',
    isToday: !!(parsed && parsed.isToday),
    activityTimestamp: parsed ? parsed.timestamp : 0,
    activityIsPast: !!(parsed && parsed.isPast)
  };
}

function computeStaffView(tasks, staffFilter, staffKeyword, selectedDate) {
  const kw = (staffKeyword || '').trim().toLowerCase();
  const counts = { all: tasks.length, claimable: 0, mine: 0, ended: 0 };
  const dateCounts = {};
  tasks.forEach((t) => {
    const isEnded =
      t.status === 'done' || t.activityStatus === 'closed' || t.activityStatus === 'cancelled';
    if (t.viewer && t.viewer.canClaim) counts.claimable += 1;
    if (t.viewer && t.viewer.isParticipant) counts.mine += 1;
    if (isEnded) counts.ended += 1;
    if (t.dateKey && t.activityStatus !== 'cancelled') {
      dateCounts[t.dateKey] = (dateCounts[t.dateKey] || 0) + 1;
    }
  });
  const list = tasks.filter((t) => {
    const isEnded =
      t.status === 'done' || t.activityStatus === 'closed' || t.activityStatus === 'cancelled';
    if (staffFilter === 'claimable' && !(t.viewer && t.viewer.canClaim)) return false;
    if (staffFilter === 'mine' && !(t.viewer && t.viewer.isParticipant)) return false;
    if (staffFilter === 'ended' && !isEnded) return false;
    if (selectedDate && t.dateKey !== selectedDate) return false;
    if (!kw) return true;
    return [t.name, t.activityName, t.activityPlace, t.categoryLabel, t.deliverableText].some(
      (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
    );
  });
  return { staffFilterCounts: counts, staffFilteredTasks: list, staffDateCounts: dateCounts };
}

function buildStaffHighlights(tasks) {
  const todoItems = [];
  const returnedMine = tasks.filter(
    (t) => t.viewer && t.viewer.isParticipant && t.status === 'returned'
  ).length;
  const claimable = tasks.filter((t) => t.viewer && t.viewer.canClaim).length;
  const activeMine = tasks.filter(
    (t) => t.viewer && t.viewer.isParticipant && t.status !== 'done' && t.activityStatus === 'open'
  ).length;
  if (returnedMine > 0) {
    todoItems.push({
      key: 'returned',
      filter: 'mine',
      tone: 'tone-danger',
      label: '待修改退回 ' + returnedMine
    });
  }
  if (claimable > 0) {
    todoItems.push({
      key: 'claimable',
      filter: 'claimable',
      tone: 'tone-accent',
      label: '可报名任务 ' + claimable
    });
  }
  if (activeMine > 0) {
    todoItems.push({
      key: 'mine',
      filter: 'mine',
      tone: 'tone-sage',
      label: '我参与进行中 ' + activeMine
    });
  }
  const upcomingList = tasks
    .filter(
      (t) =>
        t.viewer &&
        t.viewer.isParticipant &&
        t.activityStatus === 'open' &&
        t.status !== 'done' &&
        t.activityTimestamp &&
        !t.activityIsPast
    )
    .sort((a, b) => a.activityTimestamp - b.activityTimestamp);
  const upcoming = upcomingList[0] || null;
  return { staffTodoItems: todoItems, nextUpcomingTask: upcoming };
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

function draftKey(built) {
  return JSON.stringify([built.activity._id, built.payload]);
}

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

const nowInit = new Date();

Page(
  session.withGuard('viewTasks', {
    data: {
      loading: false,
      saving: false,
      sheetSubmitting: false,
      activities: [],
      activityIndex: -1,
      activityCards: [],
      filteredActivityCards: [],
      directorViewMode: 'list',
      directorKeyword: '',
      directorSelectedDate: '',
      directorDateCounts: {},
      directorCalCells: [],
      directorTodoItems: [],
      workspaceOpen: false,
      activityTasks: [],
      activityPendingExitCount: 0,
      tasks: [],
      staffFilter: 'all',
      staffKeyword: '',
      staffViewMode: 'list',
      staffSelectedDate: '',
      staffDateCounts: {},
      staffCalCells: [],
      staffFilterCounts: { all: 0, claimable: 0, mine: 0, ended: 0 },
      staffFilteredTasks: [],
      staffTodoItems: [],
      nextUpcomingTask: null,
      calYear: nowInit.getFullYear(),
      calMonth: nowInit.getMonth() + 1,
      calWeekdays: CAL_WEEKDAYS,
      staffMembers: [],
      guidanceChoices: [],
      guidanceIndex: 0,
      guidanceLabel: '',
      guidanceSaving: false,
      selectedActivity: null,
      categories: CATEGORIES,
      modes: MODES,
      scopePresets: SCOPE_PRESETS,
      exitApplyPresets: EXIT_APPLY_PRESETS,
      // 创建/编辑草稿任务表单
      taskFormOpen: false,
      taskFormDirty: false,
      editingTaskId: '',
      name: '',
      categoryIndex: 0,
      deliverables: 'photo',
      deliverableOptions: buildDeliverableOptions(['photo']),
      deliverablesManual: false,
      modeIndex: 1,
      quota: '1',

      // 快捷排班套餐抽屉
      presetPacks: PRESET_PACKS,
      packSheetOpen: false,
      packCreating: false,
      selectedPackId: PRESET_PACKS[0] ? PRESET_PACKS[0].id : '',

      // 直接分派底部抽屉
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
      rejectExitReason: '',

      // 范围变更抽屉
      scopeSheetOpen: false,
      scopeMode: 'add',
      scopeTaskId: '',
      scopeActivityId: '',
      scopeTaskName: '',
      scopeReason: '',

      // 干事申请退出抽屉
      exitApplySheetOpen: false,
      exitApplyTaskId: '',
      exitApplyTaskName: '',
      exitApplyReason: ''
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    applyDirectorView(cards, kwArg, dateArg) {
      const directorKeyword = kwArg !== undefined ? kwArg : this.data.directorKeyword;
      const directorSelectedDate = dateArg !== undefined ? dateArg : this.data.directorSelectedDate;
      const kw = (directorKeyword || '').trim().toLowerCase();
      const directorDateCounts = {};
      (cards || []).forEach((c) => {
        if (c.dateKey) directorDateCounts[c.dateKey] = (directorDateCounts[c.dateKey] || 0) + 1;
      });
      const filteredActivityCards = (cards || []).filter((c) => {
        if (directorSelectedDate && c.dateKey !== directorSelectedDate) return false;
        if (!kw) return true;
        return [c.name, c.place].some((f) => f && String(f).toLowerCase().indexOf(kw) >= 0);
      });
      const directorCalCells = schedule.buildMonthGrid(
        this.data.calYear,
        this.data.calMonth,
        directorDateCounts
      );
      this.setData({
        activityCards: cards,
        filteredActivityCards,
        directorKeyword,
        directorSelectedDate,
        directorDateCounts,
        directorCalCells
      });
    },

    applyStaffView(tasks, filterArg, keywordArg, selectedDateArg) {
      const staffFilter = filterArg !== undefined ? filterArg : this.data.staffFilter;
      const staffKeyword = keywordArg !== undefined ? keywordArg : this.data.staffKeyword;
      const staffSelectedDate =
        selectedDateArg !== undefined ? selectedDateArg : this.data.staffSelectedDate;
      const { staffFilterCounts, staffFilteredTasks, staffDateCounts } = computeStaffView(
        tasks,
        staffFilter,
        staffKeyword,
        staffSelectedDate
      );
      const staffCalCells = schedule.buildMonthGrid(
        this.data.calYear,
        this.data.calMonth,
        staffDateCounts
      );
      const { staffTodoItems, nextUpcomingTask } = buildStaffHighlights(tasks);
      this.setData({
        staffFilter,
        staffKeyword,
        staffSelectedDate,
        staffFilterCounts,
        staffFilteredTasks,
        staffDateCounts,
        staffCalCells,
        staffTodoItems,
        nextUpcomingTask
      });
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await taskSvc.listTasks();
        const tasks = (res.tasks || []).map(decorateTask);
        let activities = [];
        let allActivities = [];
        let staffMembers = [];
        let guidanceChoices = [{ _id: null, label: '不使用拍摄模板' }];
        if (this.data.capabilities.manageTasks) {
          const [acts, members, types, templates] = await Promise.all([
            activitySvc.listActivities(),
            memberSvc.listMembers(),
            guidanceSvc.listTypes(),
            guidanceSvc.listTemplates()
          ]);
          allActivities = acts.activities || [];
          activities = allActivities.filter(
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
        const pendingExitTaskId = app.globalData.pendingOpenExitTaskId || '';
        delete app.globalData.pendingTaskActivityId;
        delete app.globalData.pendingOpenExitTaskId;

        const activityIndex = activities.findIndex((a) => a._id === targetId);
        const tasksByActivity = {};
        tasks.forEach((t) => {
          const list = tasksByActivity[t.activityId] || (tasksByActivity[t.activityId] = []);
          list.push(t);
        });
        const activityCards = activities.map((a) => {
          const list = tasksByActivity[a._id] || [];
          const pendingExitCount = list.reduce((sum, t) => sum + (t.pendingExitCount || 0), 0);
          const parsed = schedule.parseDateTime(a.time);
          return {
            ...a,
            taskCount: list.length,
            draftCount: list.filter((t) => t.publishStatus === 'draft').length,
            publishedCount: list.filter((t) => t.publishStatus === 'published').length,
            pendingExitCount,
            dateKey: parsed ? parsed.dateKey : '',
            dateMonth: parsed ? parsed.monthShort : '待定',
            dateDay: parsed ? parsed.dayText : '--',
            dateRel: parsed ? parsed.relativeLabel || parsed.weekday : '',
            isToday: !!(parsed && parsed.isToday)
          };
        });

        // 负责人首屏待办聚合（复用已有数据，无额外请求）
        const directorTodoItems = [];
        if (this.data.capabilities.manageTasks) {
          const pendingActReview = allActivities.filter(
            (a) =>
              (a.type !== 'supplement' &&
                a.closeStatus === 'open' &&
                a.reviewStatus === 'pending_review') ||
              a.majorChangeStatus === 'major_change_pending'
          ).length;
          const pendingDeliv = tasks.filter(
            (t) =>
              t.publishStatus === 'published' &&
              (t.status === 'pending_review' ||
                t.status === 'director_review' ||
                t.status === 'teacher_review_pending')
          ).length;
          const totalExits = tasks.reduce((sum, t) => sum + (t.pendingExitCount || 0), 0);
          if (pendingActReview > 0) {
            directorTodoItems.push({
              key: 'reviewAct',
              kind: 'goReview',
              tone: '',
              label: '待审活动 ' + pendingActReview
            });
          }
          if (pendingDeliv > 0) {
            directorTodoItems.push({
              key: 'reviewDeliv',
              kind: 'goDelivery',
              tone: 'tone-sage',
              label: '待审交付 ' + pendingDeliv
            });
          }
          if (totalExits > 0) {
            directorTodoItems.push({
              key: 'reviewExit',
              kind: 'openExit',
              tone: 'tone-danger',
              label: '退出待批 ' + totalExits
            });
          }
        }

        this.setData({
          activities,
          tasks,
          staffMembers,
          guidanceChoices,
          directorTodoItems,
          activityIndex,
          workspaceOpen: activityIndex >= 0
        });
        this.applyDirectorView(activityCards);
        this.applyStaffView(tasks);
        if (activityIndex >= 0) this.selectActivity(activityIndex);
        else {
          this.setData({
            selectedActivity: null,
            activityTasks: [],
            activityPendingExitCount: 0
          });
        }
        if (pendingExitTaskId && this.data.capabilities.manageTasks) {
          this.onReviewExit({ currentTarget: { dataset: { id: pendingExitTaskId } } });
        }
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onTapDirectorTodo(e) {
      const kind = e.currentTarget.dataset.kind;
      haptics.light();
      if (kind === 'goReview') wx.navigateTo({ url: '/pages/review/review' });
      else if (kind === 'goDelivery') this.goDelivery();
      else if (kind === 'openExit') this.onReviewExit({});
    },

    onTapStaffTodo(e) {
      const filter = e.currentTarget.dataset.filter || 'all';
      haptics.light();
      this.setData({ staffViewMode: 'list' });
      this.applyStaffView(this.data.tasks, filter, this.data.staffKeyword, '');
    },

    onSwitchDirectorView(e) {
      const directorViewMode = e.currentTarget.dataset.mode || 'list';
      haptics.light();
      this.setData({ directorViewMode });
      if (directorViewMode === 'list' && this.data.directorSelectedDate) {
        this.applyDirectorView(this.data.activityCards, this.data.directorKeyword, '');
      }
    },

    onSwitchStaffView(e) {
      const staffViewMode = e.currentTarget.dataset.mode || 'list';
      haptics.light();
      this.setData({ staffViewMode });
      if (staffViewMode === 'list' && this.data.staffSelectedDate) {
        this.applyStaffView(this.data.tasks, this.data.staffFilter, this.data.staffKeyword, '');
      }
    },

    onCalPrevMonth() {
      let y = this.data.calYear;
      let m = this.data.calMonth - 1;
      if (m < 1) {
        y -= 1;
        m = 12;
      }
      this.setData({
        calYear: y,
        calMonth: m,
        directorCalCells: schedule.buildMonthGrid(y, m, this.data.directorDateCounts),
        staffCalCells: schedule.buildMonthGrid(y, m, this.data.staffDateCounts)
      });
    },

    onCalNextMonth() {
      let y = this.data.calYear;
      let m = this.data.calMonth + 1;
      if (m > 12) {
        y += 1;
        m = 1;
      }
      this.setData({
        calYear: y,
        calMonth: m,
        directorCalCells: schedule.buildMonthGrid(y, m, this.data.directorDateCounts),
        staffCalCells: schedule.buildMonthGrid(y, m, this.data.staffDateCounts)
      });
    },

    onPickDirectorDate(e) {
      const d = e.currentTarget.dataset.date;
      if (!d) return;
      haptics.light();
      const next = this.data.directorSelectedDate === d ? '' : d;
      this.applyDirectorView(this.data.activityCards, this.data.directorKeyword, next);
    },

    onClearDirectorDate() {
      this.applyDirectorView(this.data.activityCards, this.data.directorKeyword, '');
    },

    onPickStaffDate(e) {
      const d = e.currentTarget.dataset.date;
      if (!d) return;
      haptics.light();
      const next = this.data.staffSelectedDate === d ? '' : d;
      this.applyStaffView(this.data.tasks, this.data.staffFilter, this.data.staffKeyword, next);
    },

    onClearStaffDate() {
      this.applyStaffView(this.data.tasks, this.data.staffFilter, this.data.staffKeyword, '');
    },

    onDirectorSearchInput(e) {
      this.applyDirectorView(this.data.activityCards, e.detail.value || '');
    },

    onClearDirectorSearch() {
      this.applyDirectorView(this.data.activityCards, '');
    },

    onStaffFilterChange(e) {
      const filter = e.currentTarget.dataset.filter || 'all';
      haptics.light();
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
        haptics.light();
        wx.showToast({ title: '模板选择已保存', icon: 'success' });
      } catch (error) {
        wx.showToast({ title: friendly(error.code), icon: 'none' });
      } finally {
        this.setData({ guidanceSaving: false });
      }
    },

    applyCategoryIndex(categoryIndex) {
      const patch = { categoryIndex };
      if (!this.data.deliverablesManual) {
        const cat = CATEGORIES[categoryIndex] ? CATEGORIES[categoryIndex].value : 'photo';
        const defaults = CATEGORY_DEFAULT_DELIVERABLES[cat] || ['photo'];
        patch.deliverables = defaults.join(',');
        patch.deliverableOptions = buildDeliverableOptions(defaults);
      }
      this.setData(patch);
    },

    onPickCategory(e) {
      this.applyCategoryIndex(Number(e.detail.value));
    },

    onSelectCategoryChip(e) {
      haptics.light();
      this.setData({ taskFormDirty: true });
      this.applyCategoryIndex(Number(e.currentTarget.dataset.index));
    },

    onToggleDeliverable(e) {
      const val = e.currentTarget.dataset.value;
      const current = parseDeliverablesText(this.data.deliverables);
      const next =
        current.indexOf(val) >= 0 ? current.filter((x) => x !== val) : current.concat(val);
      haptics.light();
      this.setData({
        deliverables: next.join(','),
        deliverableOptions: buildDeliverableOptions(next),
        deliverablesManual: true,
        taskFormDirty: true
      });
    },

    onPickMode(e) {
      this.setData({ modeIndex: Number(e.detail.value) });
    },

    onSelectModeChip(e) {
      haptics.light();
      this.setData({ modeIndex: Number(e.currentTarget.dataset.index), taskFormDirty: true });
    },

    onQuotaStep(e) {
      const delta = Number(e.currentTarget.dataset.delta) || 0;
      const cur = Math.max(1, Number(this.data.quota) || 1);
      const next = Math.max(1, cur + delta);
      haptics.light();
      this.setData({ quota: String(next), taskFormDirty: true });
    },

    onInput(e) {
      const field = e.currentTarget.dataset.field;
      this.setData({ [field]: e.detail.value, taskFormDirty: true });
    },

    resetForm() {
      this.setRetryDraft(null);
      this.setData({
        taskFormOpen: false,
        taskFormDirty: false,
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

    onOpenPackSheet() {
      if (this.data.saving || this.data.packCreating) return;
      this.setData({
        packSheetOpen: true,
        selectedPackId: this.data.selectedPackId || (PRESET_PACKS[0] ? PRESET_PACKS[0].id : '')
      });
    },

    onClosePackSheet() {
      if (this.data.packCreating) return;
      this.setData({ packSheetOpen: false });
    },

    onSelectPack(e) {
      haptics.light();
      this.setData({ selectedPackId: e.currentTarget.dataset.id });
    },

    async onApplyPack() {
      if (this.data.packCreating) return;
      const act = currentActivity(this.data);
      const pack = workflowKit.TASK_PRESET_PACKS.find((p) => p.id === this.data.selectedPackId);
      if (!act || !pack) return;
      this.setData({ packCreating: true });
      let createdCount = 0;
      try {
        for (const tpl of pack.tasks) {
          await taskSvc.createTask({
            activityId: act._id,
            name: tpl.name,
            category: tpl.category,
            deliverables: tpl.deliverables.slice(),
            mode: tpl.mode,
            quota: tpl.quota
          });
          createdCount += 1;
        }
        haptics.medium();
        wx.showToast({ title: '已生成 ' + createdCount + ' 项任务草稿', icon: 'success' });
        this.setData({ packSheetOpen: false });
        await this.load();
      } catch (err) {
        if (createdCount > 0) {
          wx.showToast({
            title: '已生成 ' + createdCount + ' 项草稿，其余失败：' + friendly(err.code),
            icon: 'none'
          });
          this.setData({ packSheetOpen: false });
          await this.load();
        } else {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
      } finally {
        this.setData({ packCreating: false });
      }
    },

    onCopyWeeklyBroadcast() {
      const res = workflowKit.buildWeeklyBroadcast(this.data.activities, this.data.tasks);
      if (!res.activityCount) {
        wx.showToast({ title: '未来 7 天暂无已承接活动安排', icon: 'none' });
        return;
      }
      if (!wx.setClipboardData) return;
      wx.setClipboardData({
        data: res.text,
        success: () => {
          haptics.medium();
          wx.showToast({
            title: '已复制本周 ' + res.activityCount + ' 场排班播报',
            icon: 'success'
          });
        }
      });
    },

    onCloseTaskForm() {
      if (this.data.saving) return;
      if (
        this.data.taskFormDirty &&
        typeof wx !== 'undefined' &&
        typeof wx.showModal === 'function'
      ) {
        wx.showModal({
          title: '放弃未保存任务？',
          content: '当前填写的任务内容尚未保存，关闭后将不会保留。',
          confirmText: '放弃并关闭',
          cancelText: '继续填写',
          success: (r) => {
            if (r && r.confirm) this.resetForm();
          }
        });
        return;
      }
      this.resetForm();
    },

    setRetryDraft(retry) {
      this.retryDraft = retry;
      this.retryMemberId = this.data.currentMemberId;
      writeRetryMemory(this.data.currentMemberId, retry);
    },

    currentRetry() {
      const memberId = this.data.currentMemberId;
      if (this.retryDraft === undefined || this.retryMemberId !== memberId) {
        this.retryDraft = readRetryMemory(memberId);
        this.retryMemberId = memberId;
      }
      return this.retryDraft;
    },

    pendingRetryDraft(built) {
      const r = this.currentRetry();
      if (!r) return null;
      const t = (this.data.tasks || []).find((x) => x._id === r.taskId);
      return t && t.publishStatus === 'draft' && t.activityId === built.activity._id ? t : null;
    },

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
        taskFormDirty: false,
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
        haptics.light();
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
        haptics.light();
        wx.showToast({ title: '已删除草稿', icon: 'success' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      }
    },

    async onSave() {
      if (this.data.saving) return;
      const built = this.buildPayload();
      if (!built) return;
      this.setData({ saving: true });
      try {
        let title = '已保存任务草稿';
        if (built.pendingSupplement) {
          await supplementSvc.acceptSupplement(built.activity._id, built.payload);
          title = '已承接并发布补充任务';
        } else {
          const reuse = this.reusableDraft(built);
          if (!reuse) await taskSvc.createTask(built.payload);
          else if (reuse.publishStatus !== 'draft') title = '该任务已发布';
        }
        haptics.light();
        wx.showToast({ title, icon: 'success' });
        this.resetForm();
        await this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    async onSaveAndPublish() {
      if (this.data.saving) return;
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
          haptics.medium();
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
        haptics.medium();
        wx.showToast({ title: '已首次完整发布', icon: 'success' });
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      }
    },

    // 范围新增 / 移出底部抽屉（替代 Editable Modal）
    onAddToScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      this.setData({
        scopeSheetOpen: true,
        scopeMode: 'add',
        scopeTaskId: taskId,
        scopeActivityId: t.activityId,
        scopeTaskName: t.name || '',
        scopeReason: ''
      });
    },

    onRemoveScope(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      if (!t) return;
      this.setData({
        scopeSheetOpen: true,
        scopeMode: 'remove',
        scopeTaskId: taskId,
        scopeActivityId: t.activityId,
        scopeTaskName: t.name || '',
        scopeReason: ''
      });
    },

    onCloseScopeSheet() {
      if (this.data.sheetSubmitting) return;
      this.setData({ scopeSheetOpen: false, scopeReason: '' });
    },

    onPickScopePreset(e) {
      this.setData({ scopeReason: e.currentTarget.dataset.text || '' });
    },

    onScopeReasonInput(e) {
      this.setData({ scopeReason: e.detail.value });
    },

    async onConfirmScope() {
      if (this.data.sheetSubmitting) return;
      const reason = (this.data.scopeReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写原因', icon: 'none' });
        return;
      }
      const addIds = this.data.scopeMode === 'add' ? [this.data.scopeTaskId] : [];
      const removeIds = this.data.scopeMode === 'remove' ? [this.data.scopeTaskId] : [];
      this.setData({ sheetSubmitting: true });
      try {
        await taskSvc.changeScope(this.data.scopeActivityId, addIds, removeIds, reason);
        haptics.medium();
        wx.showToast({
          title: this.data.scopeMode === 'add' ? '已纳入范围' : '已移出范围',
          icon: 'success'
        });
        this.setData({ scopeSheetOpen: false, scopeReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    // 直接分派底部抽屉
    onAssign(e) {
      const taskId = e.currentTarget.dataset.id;
      const staff = this.data.staffMembers || [];
      if (!staff.length) {
        wx.showToast({ title: '暂无可分派的干事', icon: 'none' });
        return;
      }
      const t = this.data.tasks.find((x) => x._id === taskId);
      const assignCandidates = workflowKit.buildAssignCandidates(
        staff,
        this.data.tasks,
        t,
        this.data.selectedActivity
      );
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
      if (this.data.sheetSubmitting) return;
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
      haptics.light();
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
        haptics.medium();
        wx.showToast({ title: '已分派', icon: 'success' });
        this.setData({ assignSheetOpen: false, assignSelectedId: '', assignKeyword: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    // 移出成员底部抽屉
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
      if (this.data.sheetSubmitting) return;
      this.setData({ removeSheetOpen: false, removeSelectedId: '', removeReason: '' });
    },

    onPickRemoveMember(e) {
      const id = e.currentTarget.dataset.id;
      const removingIsOwner = id === this.data.removeDeliverOwnerId;
      const newOwnerCandidates = removingIsOwner
        ? this.data.removeCandidates.filter((p) => p.memberId !== id)
        : [];
      haptics.light();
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
        haptics.medium();
        wx.showToast({ title: '已移出成员', icon: 'success' });
        this.setData({ removeSheetOpen: false, removeSelectedId: '', removeReason: '' });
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

    // 认领开放任务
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
          await subscribe.requestSubscribe(['taskUpdate']);
          try {
            await claimSvc.claimTask(taskId);
            haptics.medium();
            wx.showToast({ title: '认领成功', icon: 'success' });
            that.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    },

    // 申请退出底部抽屉（替代 Editable Modal）
    onRequestExit(e) {
      const taskId = e.currentTarget.dataset.id;
      const t = this.data.tasks.find((x) => x._id === taskId);
      this.setData({
        exitApplySheetOpen: true,
        exitApplyTaskId: taskId,
        exitApplyTaskName: t ? t.name : '',
        exitApplyReason: ''
      });
    },

    onCloseExitApply() {
      if (this.data.sheetSubmitting) return;
      this.setData({ exitApplySheetOpen: false, exitApplyReason: '' });
    },

    onPickExitApplyPreset(e) {
      this.setData({ exitApplyReason: e.currentTarget.dataset.text || '' });
    },

    onExitApplyReasonInput(e) {
      this.setData({ exitApplyReason: e.detail.value });
    },

    async onConfirmExitApply() {
      if (this.data.sheetSubmitting) return;
      const reason = (this.data.exitApplyReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写退出原因', icon: 'none' });
        return;
      }
      this.setData({ sheetSubmitting: true });
      try {
        await subscribe.requestSubscribe(['taskUpdate']);
        await claimSvc.requestExit(this.data.exitApplyTaskId, reason);
        haptics.medium();
        wx.showToast({ title: '已提交退出申请', icon: 'success' });
        this.setData({ exitApplySheetOpen: false, exitApplyReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    // 退出审批底部抽屉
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
      if (this.data.sheetSubmitting) return;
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
        haptics.medium();
        wx.showToast({ title: '已批准退出', icon: 'success' });
        const remain = this.data.exitRequests.filter((r) => r._id !== id);
        this.setData({ exitRequests: remain });
        if (!remain.length) this.setData({ exitSheetOpen: false });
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
        haptics.medium();
        wx.showToast({ title: '已拒绝退出', icon: 'success' });
        const remain = this.data.exitRequests.filter((r) => r._id !== id);
        this.setData({ exitRequests: remain, rejectingExitId: '', rejectExitReason: '' });
        if (!remain.length) this.setData({ exitSheetOpen: false });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    onShareAppMessage(res) {
      if (res && res.from === 'button' && res.target && res.target.dataset) {
        const ds = res.target.dataset;
        if (ds.id) {
          const remainText = Number(ds.remain) > 0 ? '（余 ' + ds.remain + ' 席）' : '';
          return {
            title: '【拍摄招募】' + (ds.act ? ds.act + ' · ' : '') + (ds.name || '') + remainText,
            path: '/pages/tasks/task-detail?id=' + ds.id
          };
        }
      }
      return {
        title: '融媒同频 · 任务招募与协作工作台',
        path: '/pages/tasks/tasks'
      };
    }
  })
);
