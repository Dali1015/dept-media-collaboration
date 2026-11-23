const session = require('../../utils/session');
const activitySvc = require('../../services/activity');
const supplementSvc = require('../../services/supplement');
const schedule = require('../../utils/schedule');
const { parseNoticeText } = require('../../utils/notice-parser');
const subscribe = require('../../utils/subscribe');
const haptics = require('../../utils/haptics');
const workflowKit = require('../../utils/workflow-kit');

const REVIEW_LABELS = {
  draft: '草稿',
  pending_review: '审核中',
  accepted: '已承接',
  rejected: '已拒绝',
  need_more: '待补充'
};
const CLOSE_LABELS = { open: '进行中', closed: '已关闭', cancelled: '已取消' };
const FORM_PRESETS = ['会议论坛', '晚会演出', '人物专访', '户外活动'];
const REQ_PRESETS = ['现场照片', '现场视频', '剪辑成片', '图文快传'];
const CANCEL_PRESETS = ['主办方临时取消活动', '活动延期另行通知', '档期冲突撤销申请'];
const CAL_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function splitTime(value) {
  const text = (value || '').trim();
  const matched = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/);
  return matched ? { date: matched[1], clock: matched[2] } : { date: '', clock: '' };
}

function splitDate(value) {
  const text = (value || '').trim();
  const matched = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return matched ? matched[1] : '';
}

function composeTime(date, clock) {
  return date && clock ? date + ' ' + clock : '';
}

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写完整信息',
    ACT_NOT_EDITABLE: '当前状态不可编辑',
    ACT_BAD_STATE: '当前状态不可操作',
    ACT_NOT_CLOSED: '原活动未关闭，无法录入补充需求',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

function isPendingItem(a) {
  return (
    a.closeStatus === 'open' &&
    (['draft', 'pending_review', 'need_more', 'rejected'].indexOf(a.reviewStatus) >= 0 ||
      a.majorChangeStatus === 'major_change_pending')
  );
}

function decorateActivity(a) {
  const parsed = schedule.parseDateTime(a.time);
  const reviewLabel = REVIEW_LABELS[a.reviewStatus] || a.reviewStatus;
  const closeLabel = CLOSE_LABELS[a.closeStatus] || a.closeStatus;
  return {
    ...a,
    reviewLabel,
    closeLabel,
    primaryBadgeLabel: a.closeStatus !== 'open' ? closeLabel : reviewLabel,
    dateKey: parsed ? parsed.dateKey : '',
    dateMonth: parsed ? parsed.monthShort : '待定',
    dateDay: parsed ? parsed.dayText : '--',
    dateRel: parsed ? parsed.relativeLabel || parsed.weekday : '',
    isToday: !!(parsed && parsed.isToday)
  };
}

function computeFiltered(activities, statusFilter, searchKeyword, selectedDate) {
  const kw = (searchKeyword || '').trim().toLowerCase();
  const counts = {
    all: activities.length,
    open: 0,
    pending: 0,
    ended: 0
  };
  const dateCounts = {};
  activities.forEach((a) => {
    if (a.closeStatus === 'open') counts.open += 1;
    else counts.ended += 1;
    if (isPendingItem(a)) counts.pending += 1;
    if (a.dateKey && a.closeStatus !== 'cancelled') {
      dateCounts[a.dateKey] = (dateCounts[a.dateKey] || 0) + 1;
    }
  });
  const filteredActivities = activities.filter((a) => {
    if (statusFilter === 'open' && a.closeStatus !== 'open') return false;
    if (statusFilter === 'pending' && !isPendingItem(a)) return false;
    if (statusFilter === 'ended' && a.closeStatus === 'open') return false;
    if (selectedDate && a.dateKey !== selectedDate) return false;
    if (!kw) return true;
    return [a.name, a.place, a.host, a.mediaRequirement].some(
      (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
    );
  });
  return { filterCounts: counts, filteredActivities, dateCounts };
}

function buildTodoItems(activities, caps) {
  const list = [];
  if (caps.reviewActivities) {
    const pendingReview = activities.filter(
      (a) =>
        (a.type !== 'supplement' &&
          a.closeStatus === 'open' &&
          a.reviewStatus === 'pending_review') ||
        a.majorChangeStatus === 'major_change_pending'
    ).length;
    if (pendingReview > 0) {
      list.push({
        key: 'review',
        kind: 'goReview',
        tone: '',
        label: '待审核/复核 ' + pendingReview
      });
    }
  }
  if (caps.manageActivities) {
    const drafts = activities.filter(
      (a) => a.closeStatus === 'open' && a.type !== 'supplement' && a.reviewStatus === 'draft'
    ).length;
    const returned = activities.filter(
      (a) =>
        a.closeStatus === 'open' &&
        a.type !== 'supplement' &&
        (a.reviewStatus === 'need_more' || a.reviewStatus === 'rejected')
    ).length;
    if (returned > 0) {
      list.push({
        key: 'returned',
        kind: 'filterPending',
        tone: 'tone-danger',
        label: '退回/待补充 ' + returned
      });
    }
    if (drafts > 0) {
      list.push({
        key: 'drafts',
        kind: 'filterPending',
        tone: 'tone-accent',
        label: '待提审草稿 ' + drafts
      });
    }
  }
  return list;
}

const nowInit = new Date();

Page(
  session.withGuard('viewActivities', {
    data: {
      loading: false,
      saving: false,
      majorSaving: false,
      sheetSubmitting: false,
      formOpen: false,
      formDirty: false,
      statusFilter: 'all',
      searchKeyword: '',
      viewMode: 'list',
      calYear: nowInit.getFullYear(),
      calMonth: nowInit.getMonth() + 1,
      calWeekdays: CAL_WEEKDAYS,
      calCells: [],
      dateCounts: {},
      selectedDate: '',
      filterCounts: { all: 0, open: 0, pending: 0, ended: 0 },
      pendingReviewCount: 0,
      todoItems: [],
      activities: [],
      filteredActivities: [],
      formPresets: FORM_PRESETS,
      reqPresets: REQ_PRESETS,
      cancelPresets: CANCEL_PRESETS,
      // 粘贴智能拆单
      pasteOpen: false,
      pasteText: '',
      // 表单（新建或编辑共用）
      editingId: '',
      name: '',
      form: '',
      time: '',
      place: '',
      host: '',
      mediaRequirement: '',
      shootingFocus: '',
      deliverDeadline: '',
      deliverDeadlineDate: '',
      externalContact: '',
      mediaUsage: '',
      attachmentNote: '',
      timeDate: '',
      timeClock: '',
      formClashes: [],
      errors: {},
      // 重大变更复核表单
      majorEditingId: '',
      majorActivityName: '',
      majorTime: '',
      majorTimeDate: '',
      majorTimeClock: '',
      majorPlace: '',
      majorForm: '',
      majorRequirement: '',
      majorDeadline: '',
      majorDeadlineDate: '',
      majorReason: '',
      // 补充需求抽屉
      supplementSheetOpen: false,
      supplementActivityId: '',
      supplementActivityName: '',
      supplementRequirement: '',
      // 取消活动抽屉
      cancelSheetOpen: false,
      cancelActivityId: '',
      cancelActivityName: '',
      cancelReason: ''
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    applyView(activities, statusFilter, searchKeyword, selectedDateArg) {
      const filter = statusFilter !== undefined ? statusFilter : this.data.statusFilter;
      const kw = searchKeyword !== undefined ? searchKeyword : this.data.searchKeyword;
      const selectedDate = selectedDateArg !== undefined ? selectedDateArg : this.data.selectedDate;
      const { filterCounts, filteredActivities, dateCounts } = computeFiltered(
        activities,
        filter,
        kw,
        selectedDate
      );
      const pendingReviewCount = activities.filter(
        (a) =>
          (a.type !== 'supplement' &&
            a.closeStatus === 'open' &&
            a.reviewStatus === 'pending_review') ||
          a.majorChangeStatus === 'major_change_pending'
      ).length;
      const calCells = schedule.buildMonthGrid(this.data.calYear, this.data.calMonth, dateCounts);
      const todoItems = buildTodoItems(activities, this.data.capabilities || {});
      this.setData({
        activities,
        statusFilter: filter,
        searchKeyword: kw,
        selectedDate,
        dateCounts,
        calCells,
        filterCounts,
        filteredActivities,
        pendingReviewCount,
        todoItems
      });
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities();
        const activities = (res.activities || []).map(decorateActivity);
        this.applyView(activities);
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onTapTodo(e) {
      const kind = e.currentTarget.dataset.kind;
      haptics.light();
      if (kind === 'goReview') {
        this.goReview();
      } else {
        this.setData({ viewMode: 'list' });
        this.applyView(this.data.activities, 'pending', this.data.searchKeyword, '');
      }
    },

    onCopyWeeklyBroadcast() {
      const res = workflowKit.buildWeeklyBroadcast(this.data.activities, []);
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
            title: '已复制本周 ' + res.activityCount + ' 场活动播报',
            icon: 'success'
          });
        }
      });
    },

    onSwitchViewMode(e) {
      const viewMode = e.currentTarget.dataset.mode || 'list';
      haptics.light();
      if (viewMode === 'list' && this.data.selectedDate) {
        this.setData({ viewMode });
        this.applyView(this.data.activities, this.data.statusFilter, this.data.searchKeyword, '');
      } else {
        this.setData({ viewMode });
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
        calCells: schedule.buildMonthGrid(y, m, this.data.dateCounts)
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
        calCells: schedule.buildMonthGrid(y, m, this.data.dateCounts)
      });
    },

    onCalPickDate(e) {
      const d = e.currentTarget.dataset.date;
      if (!d) return;
      haptics.light();
      const next = this.data.selectedDate === d ? '' : d;
      this.applyView(this.data.activities, this.data.statusFilter, this.data.searchKeyword, next);
    },

    onCalClearDate() {
      this.applyView(this.data.activities, this.data.statusFilter, this.data.searchKeyword, '');
    },

    onFilterChange(e) {
      const filter = e.currentTarget.dataset.filter || 'all';
      haptics.light();
      this.applyView(this.data.activities, filter, this.data.searchKeyword);
    },

    onSearchInput(e) {
      this.applyView(this.data.activities, this.data.statusFilter, e.detail.value || '');
    },

    onClearSearch() {
      this.applyView(this.data.activities, this.data.statusFilter, '');
    },

    refreshClashes(timeVal, excludeId) {
      return schedule.detectClashes(timeVal, this.data.activities, excludeId);
    },

    onInput(e) {
      const field = e.currentTarget.dataset.field;
      const patch = { [field]: e.detail.value, formDirty: true };
      if (this.data.errors[field]) {
        patch['errors.' + field] = '';
      }
      this.setData(patch);
    },

    onPickFormPreset(e) {
      const value = e.currentTarget.dataset.value || '';
      haptics.light();
      this.setData({ form: value, formDirty: true, 'errors.form': '' });
    },

    onToggleReqPreset(e) {
      const value = e.currentTarget.dataset.value || '';
      if (!value) return;
      haptics.light();
      const parts = String(this.data.mediaRequirement || '')
        .split(/[、,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const next =
        parts.indexOf(value) >= 0 ? parts.filter((x) => x !== value) : parts.concat(value);
      this.setData({
        mediaRequirement: next.join('、'),
        formDirty: true,
        'errors.mediaRequirement': ''
      });
    },

    onTogglePaste() {
      this.setData({ pasteOpen: !this.data.pasteOpen });
    },

    onPasteInput(e) {
      this.setData({ pasteText: e.detail.value });
    },

    onClearPaste() {
      this.setData({ pasteText: '' });
    },

    onParsePaste() {
      const parsed = parseNoticeText(this.data.pasteText);
      if (!parsed.matchedCount) {
        wx.showToast({ title: '未识别到明显字段，请手动补充', icon: 'none' });
        return;
      }
      haptics.medium();
      const f = parsed.fields;
      const time =
        f.time || composeTime(f.timeDate || this.data.timeDate, f.timeClock || this.data.timeClock);
      const patch = {
        formDirty: true,
        pasteOpen: false,
        errors: {}
      };
      if (f.name) patch.name = f.name;
      if (f.form) patch.form = f.form;
      if (f.timeDate) patch.timeDate = f.timeDate;
      if (f.timeClock) patch.timeClock = f.timeClock;
      if (time) {
        patch.time = time;
        patch.formClashes = this.refreshClashes(time, this.data.editingId);
      }
      if (f.place) patch.place = f.place;
      if (f.host) patch.host = f.host;
      if (f.mediaRequirement) patch.mediaRequirement = f.mediaRequirement;
      if (f.shootingFocus) patch.shootingFocus = f.shootingFocus;
      if (f.mediaUsage) patch.mediaUsage = f.mediaUsage;
      if (f.deliverDeadline) patch.deliverDeadline = f.deliverDeadline;
      if (f.deliverDeadlineDate) patch.deliverDeadlineDate = f.deliverDeadlineDate;
      if (f.externalContact) patch.externalContact = f.externalContact;
      this.setData(patch);
      wx.showToast({ title: '已识别 ' + parsed.matchedCount + ' 项信息，请核对', icon: 'none' });
    },

    onPickDate(e) {
      const timeDate = e.detail.value;
      const time = composeTime(timeDate, this.data.timeClock) || timeDate;
      this.setData({
        timeDate,
        time: composeTime(timeDate, this.data.timeClock),
        formDirty: true,
        formClashes: this.refreshClashes(time, this.data.editingId)
      });
      if (this.data.errors.time) this.setData({ 'errors.time': '' });
    },

    onPickTime(e) {
      const timeClock = e.detail.value;
      const time = composeTime(this.data.timeDate, timeClock);
      this.setData({
        timeClock,
        time,
        formDirty: true,
        formClashes: this.refreshClashes(time || this.data.timeDate, this.data.editingId)
      });
      if (this.data.errors.time) this.setData({ 'errors.time': '' });
    },

    onPickDeliverDeadline(e) {
      const val = e.detail.value;
      this.setData({ deliverDeadlineDate: val, deliverDeadline: val, formDirty: true });
    },

    onPickMajorDate(e) {
      const majorTimeDate = e.detail.value;
      this.setData({
        majorTimeDate,
        majorTime: composeTime(majorTimeDate, this.data.majorTimeClock)
      });
    },

    onPickMajorTime(e) {
      const majorTimeClock = e.detail.value;
      this.setData({
        majorTimeClock,
        majorTime: composeTime(this.data.majorTimeDate, majorTimeClock)
      });
    },

    onPickMajorDeadline(e) {
      const val = e.detail.value;
      this.setData({ majorDeadlineDate: val, majorDeadline: val });
    },

    resetForm() {
      this.setData({
        formOpen: false,
        formDirty: false,
        pasteOpen: false,
        pasteText: '',
        editingId: '',
        name: '',
        form: '',
        time: '',
        place: '',
        host: '',
        mediaRequirement: '',
        shootingFocus: '',
        deliverDeadline: '',
        deliverDeadlineDate: '',
        externalContact: '',
        mediaUsage: '',
        attachmentNote: '',
        timeDate: '',
        timeClock: '',
        formClashes: [],
        errors: {}
      });
    },

    onOpenCreate() {
      if (this.data.saving) return;
      this.resetForm();
      this.setData({ formOpen: true });
    },

    onCloseForm() {
      if (this.data.saving) return;
      if (this.data.formDirty && typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
        wx.showModal({
          title: '放弃未保存内容？',
          content: '当前填写的活动信息尚未保存，关闭后将不会保留。',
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

    onNew() {
      this.resetForm();
    },

    onEdit(e) {
      const id = e.currentTarget.dataset.id;
      const a = this.data.activities.find((x) => x._id === id);
      if (!a) return;
      const timeParts = splitTime(a.time);
      this.setData({
        formOpen: true,
        formDirty: false,
        pasteOpen: false,
        editingId: id,
        name: a.name || '',
        form: a.form || '',
        time: a.time || '',
        timeDate: timeParts.date,
        timeClock: timeParts.clock,
        place: a.place || '',
        host: a.host || '',
        mediaRequirement: a.mediaRequirement || '',
        shootingFocus: a.shootingFocus || '',
        deliverDeadline: a.deliverDeadline || '',
        deliverDeadlineDate: splitDate(a.deliverDeadline),
        externalContact: a.externalContact || '',
        mediaUsage: a.mediaUsage || '',
        attachmentNote: a.attachmentNote || '',
        formClashes: this.refreshClashes(a.time, id),
        errors: {}
      });
    },

    validateActivityForm() {
      const d = this.data;
      const time =
        d.timeDate && d.timeClock ? composeTime(d.timeDate, d.timeClock) : (d.time || '').trim();
      const errors = {};
      if (!(d.name || '').trim()) errors.name = '请填写活动名称';
      if (!(d.form || '').trim()) errors.form = '请填写活动形式';
      if (!time) errors.time = '请选择活动时间';
      if (!(d.place || '').trim()) errors.place = '请填写活动地点';
      if (!(d.host || '').trim()) errors.host = '请填写主办部门';
      if (!(d.mediaRequirement || '').trim()) errors.mediaRequirement = '请填写影像需求';
      if (Object.keys(errors).length) {
        this.setData({ errors });
        wx.showToast({ title: '请检查标红字段', icon: 'none' });
        return null;
      }
      return {
        name: d.name,
        form: d.form,
        time,
        place: d.place,
        host: d.host,
        mediaRequirement: d.mediaRequirement,
        shootingFocus: d.shootingFocus,
        deliverDeadline: d.deliverDeadline,
        externalContact: d.externalContact,
        mediaUsage: d.mediaUsage,
        attachmentNote: d.attachmentNote
      };
    },

    async onSave() {
      if (this.data.saving) return; // F5：提交进行中，防止连点重复创建
      const fields = this.validateActivityForm();
      if (!fields) return;
      this.setData({ saving: true });
      try {
        if (this.data.editingId) {
          await activitySvc.updateActivity(this.data.editingId, fields);
          wx.showToast({ title: '已保存', icon: 'success' });
        } else {
          await activitySvc.createActivity(fields);
          wx.showToast({ title: '已保存草稿', icon: 'success' });
        }
        haptics.light();
        this.resetForm();
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    async onSaveAndSubmit() {
      if (this.data.saving) return;
      const fields = this.validateActivityForm();
      if (!fields) return;
      const wasNew = !this.data.editingId;
      let targetId = this.data.editingId;
      this.setData({ saving: true });
      try {
        await subscribe.requestSubscribe(['activityReview']);
        if (targetId) {
          await activitySvc.updateActivity(targetId, fields);
        } else {
          const res = await activitySvc.createActivity(fields);
          targetId = res && res.activityId ? res.activityId : '';
          if (targetId) this.setData({ editingId: targetId });
        }
        if (targetId) {
          await activitySvc.submitReview(targetId);
        }
        haptics.medium();
        wx.showToast({ title: '已保存并提交审核', icon: 'success' });
        this.resetForm();
        this.load();
      } catch (e) {
        wx.showToast({
          title: targetId && wasNew ? '草稿已保存，提审失败请重试' : friendly(e.code),
          icon: 'none'
        });
        if (targetId) this.load();
      } finally {
        this.setData({ saving: false });
      }
    },

    async onSubmit(e) {
      const activityId = e.currentTarget.dataset.id;
      await subscribe.requestSubscribe(['activityReview']);
      try {
        await activitySvc.submitReview(activityId);
        haptics.medium();
        wx.showToast({ title: '已提交审核', icon: 'success' });
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      }
    },

    // R17：重大变更支持时间、地点、形式、影像需求、交付截止五类字段。
    onMajorChange(e) {
      const id = e.currentTarget.dataset.id;
      const a = this.data.activities.find((x) => x._id === id);
      if (!a) return;
      const timeParts = splitTime(a.time);
      this.setData({
        majorEditingId: id,
        majorActivityName: a.name || '',
        majorTime: a.time || '',
        majorTimeDate: timeParts.date,
        majorTimeClock: timeParts.clock,
        majorPlace: a.place || '',
        majorForm: a.form || '',
        majorRequirement: a.mediaRequirement || '',
        majorDeadline: a.deliverDeadline || '',
        majorDeadlineDate: splitDate(a.deliverDeadline),
        majorReason: ''
      });
    },

    onCancelMajorChange() {
      if (this.data.majorSaving) return;
      this.setData({ majorEditingId: '', majorActivityName: '', majorReason: '' });
    },

    async onSubmitMajorChange() {
      if (this.data.majorSaving) return;
      const d = this.data;
      const a = d.activities.find((x) => x._id === d.majorEditingId);
      if (!a) return;
      const reason = (d.majorReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写变更原因', icon: 'none' });
        return;
      }
      const pairs = [
        ['time', d.majorTime],
        ['place', d.majorPlace],
        ['form', d.majorForm],
        ['mediaRequirement', d.majorRequirement],
        ['deliverDeadline', d.majorDeadline]
      ];
      const before = {};
      const after = {};
      pairs.forEach(([k, v]) => {
        const oldValue = a[k] || '';
        const newValue = (v || '').trim();
        if (newValue !== oldValue) {
          before[k] = oldValue;
          after[k] = newValue;
        }
      });
      if (!Object.keys(after).length) {
        wx.showToast({ title: '未修改任何字段', icon: 'none' });
        return;
      }
      this.setData({ majorSaving: true });
      try {
        await activitySvc.submitMajorChange(d.majorEditingId, before, after, reason);
        haptics.medium();
        wx.showToast({ title: '已提交复核', icon: 'success' });
        this.setData({ majorEditingId: '', majorActivityName: '', majorReason: '' });
        this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ majorSaving: false });
      }
    },

    goReview() {
      wx.navigateTo({ url: '/pages/review/review' });
    },

    goAdmin() {
      wx.switchTab({ url: '/pages/admin/admin' });
    },

    goDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (!id) return;
      wx.navigateTo({ url: '/pages/activities/activity-detail?id=' + id });
    },

    onSupplement(e) {
      const id = e.currentTarget.dataset.id;
      const a = this.data.activities.find((x) => x._id === id);
      if (!a) return;
      this.setData({
        supplementSheetOpen: true,
        supplementActivityId: id,
        supplementActivityName: a.name || '',
        supplementRequirement: ''
      });
    },

    onCloseSupplement() {
      if (this.data.sheetSubmitting) return;
      this.setData({ supplementSheetOpen: false, supplementRequirement: '' });
    },

    onSupplementInput(e) {
      this.setData({ supplementRequirement: e.detail.value });
    },

    async onConfirmSupplement() {
      if (this.data.sheetSubmitting) return;
      const requirement = (this.data.supplementRequirement || '').trim();
      if (!requirement) {
        wx.showToast({ title: '请填写补充需求', icon: 'none' });
        return;
      }
      this.setData({ sheetSubmitting: true });
      try {
        await supplementSvc.createSupplement(this.data.supplementActivityId, requirement);
        haptics.medium();
        wx.showToast({ title: '已录入补充需求', icon: 'success' });
        this.setData({ supplementSheetOpen: false, supplementRequirement: '' });
        this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    },

    onAcceptSupplement(e) {
      session.openTaskActivity(e.currentTarget.dataset.id);
    },

    onCancel(e) {
      const id = e.currentTarget.dataset.id;
      const a = this.data.activities.find((x) => x._id === id);
      if (!a) return;
      this.setData({
        cancelSheetOpen: true,
        cancelActivityId: id,
        cancelActivityName: a.name || '',
        cancelReason: ''
      });
    },

    onCloseCancel() {
      if (this.data.sheetSubmitting) return;
      this.setData({ cancelSheetOpen: false, cancelReason: '' });
    },

    onPickCancelPreset(e) {
      this.setData({ cancelReason: e.currentTarget.dataset.text || '' });
    },

    onCancelReasonInput(e) {
      this.setData({ cancelReason: e.detail.value });
    },

    async onConfirmCancel() {
      if (this.data.sheetSubmitting) return;
      const reason = (this.data.cancelReason || '').trim();
      this.setData({ sheetSubmitting: true });
      try {
        await activitySvc.cancelActivity(this.data.cancelActivityId, reason || null);
        haptics.medium();
        wx.showToast({ title: '已取消', icon: 'success' });
        this.setData({ cancelSheetOpen: false, cancelReason: '' });
        this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ sheetSubmitting: false });
      }
    }
  })
);
