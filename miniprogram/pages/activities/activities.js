const session = require('../../utils/session');
const activitySvc = require('../../services/activity');
const supplementSvc = require('../../services/supplement');

const REVIEW_LABELS = {
  draft: '草稿',
  pending_review: '审核中',
  accepted: '已承接',
  rejected: '已拒绝',
  need_more: '待补充'
};
const CLOSE_LABELS = { open: '进行中', closed: '已关闭', cancelled: '已取消' };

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

function computeFiltered(activities, statusFilter, searchKeyword) {
  const kw = (searchKeyword || '').trim().toLowerCase();
  const counts = {
    all: activities.length,
    open: 0,
    pending: 0,
    ended: 0
  };
  activities.forEach((a) => {
    if (a.closeStatus === 'open') counts.open += 1;
    else counts.ended += 1;
    if (isPendingItem(a)) counts.pending += 1;
  });
  const filteredActivities = activities.filter((a) => {
    if (statusFilter === 'open' && a.closeStatus !== 'open') return false;
    if (statusFilter === 'pending' && !isPendingItem(a)) return false;
    if (statusFilter === 'ended' && a.closeStatus === 'open') return false;
    if (!kw) return true;
    return [a.name, a.place, a.host, a.mediaRequirement].some(
      (f) => f && String(f).toLowerCase().indexOf(kw) >= 0
    );
  });
  return { filterCounts: counts, filteredActivities };
}

Page(
  session.withGuard('viewActivities', {
    data: {
      loading: false,
      saving: false,
      majorSaving: false,
      formOpen: false,
      statusFilter: 'all',
      searchKeyword: '',
      filterCounts: { all: 0, open: 0, pending: 0, ended: 0 },
      pendingReviewCount: 0,
      activities: [],
      filteredActivities: [],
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
      // 活动时间拆分为日期与时刻两个系统选择器
      timeDate: '',
      timeClock: '',
      // 字段级错误提示（红字显示在对应字段下方）
      errors: {},
      // R17：重大变更复核表单（仅可改需复核的字段）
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
      majorReason: ''
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    applyView(activities, statusFilter, searchKeyword) {
      const filter = statusFilter !== undefined ? statusFilter : this.data.statusFilter;
      const kw = searchKeyword !== undefined ? searchKeyword : this.data.searchKeyword;
      const { filterCounts, filteredActivities } = computeFiltered(activities, filter, kw);
      const pendingReviewCount = activities.filter(
        (a) =>
          (a.type !== 'supplement' &&
            a.closeStatus === 'open' &&
            a.reviewStatus === 'pending_review') ||
          a.majorChangeStatus === 'major_change_pending'
      ).length;
      this.setData({
        activities,
        statusFilter: filter,
        searchKeyword: kw,
        filterCounts,
        filteredActivities,
        pendingReviewCount
      });
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities();
        const activities = (res.activities || []).map((a) => ({
          ...a,
          reviewLabel: REVIEW_LABELS[a.reviewStatus] || a.reviewStatus,
          closeLabel: CLOSE_LABELS[a.closeStatus] || a.closeStatus
        }));
        this.applyView(activities);
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onFilterChange(e) {
      const filter = e.currentTarget.dataset.filter || 'all';
      this.applyView(this.data.activities, filter, this.data.searchKeyword);
    },

    onSearchInput(e) {
      this.applyView(this.data.activities, this.data.statusFilter, e.detail.value || '');
    },

    onClearSearch() {
      this.applyView(this.data.activities, this.data.statusFilter, '');
    },

    onInput(e) {
      const field = e.currentTarget.dataset.field;
      const patch = { [field]: e.detail.value };
      if (this.data.errors[field]) {
        patch['errors.' + field] = '';
      }
      this.setData(patch);
    },

    onPickDate(e) {
      const timeDate = e.detail.value;
      this.setData({ timeDate, time: composeTime(timeDate, this.data.timeClock) });
      if (this.data.errors.time) this.setData({ 'errors.time': '' });
    },

    onPickTime(e) {
      const timeClock = e.detail.value;
      this.setData({ timeClock, time: composeTime(this.data.timeDate, timeClock) });
      if (this.data.errors.time) this.setData({ 'errors.time': '' });
    },

    onPickDeliverDeadline(e) {
      const val = e.detail.value;
      this.setData({ deliverDeadlineDate: val, deliverDeadline: val });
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
        errors: {}
      });
    },

    onOpenCreate() {
      this.resetForm();
      this.setData({ formOpen: true });
    },

    onCloseForm() {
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
        errors: {}
      });
    },

    async onSave() {
      if (this.data.saving) return; // F5：提交进行中，防止连点重复创建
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
        return;
      }
      const fields = {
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
      this.setData({ saving: true });
      try {
        if (d.editingId) {
          await activitySvc.updateActivity(d.editingId, fields);
          wx.showToast({ title: '已保存', icon: 'success' });
        } else {
          await activitySvc.createActivity(fields);
          wx.showToast({ title: '已创建', icon: 'success' });
        }
        this.resetForm();
        this.load();
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ saving: false });
      }
    },

    async onSubmit(e) {
      const activityId = e.currentTarget.dataset.id;
      try {
        await activitySvc.submitReview(activityId);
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
      wx.showModal({
        title: '录入补充需求',
        content: '为「' + (a.name || '') + '」录入补充影像需求？原活动保持已关闭。',
        editable: true,
        placeholderText: '请填写补充需求说明',
        success: (r) => {
          if (!r.confirm) return;
          const requirement = (r.content || '').trim();
          if (!requirement) {
            wx.showToast({ title: '请填写补充需求', icon: 'none' });
            return;
          }
          supplementSvc
            .createSupplement(id, requirement)
            .then(() => {
              wx.showToast({ title: '已录入补充需求', icon: 'success' });
              this.load();
            })
            .catch((err) => wx.showToast({ title: friendly(err.code), icon: 'none' }));
        }
      });
    },

    onAcceptSupplement(e) {
      session.openTaskActivity(e.currentTarget.dataset.id);
    },

    onCancel(e) {
      const id = e.currentTarget.dataset.id;
      const a = this.data.activities.find((x) => x._id === id);
      if (!a) return;
      wx.showModal({
        title: '取消活动',
        content: '确认取消「' + (a.name || '') + '」？取消后不可恢复，未完成工作将停止。',
        editable: true,
        placeholderText: '请填写取消原因',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          try {
            await activitySvc.cancelActivity(id, reason || null);
            wx.showToast({ title: '已取消', icon: 'success' });
            this.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        }
      });
    }
  })
);
