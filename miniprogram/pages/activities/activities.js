const activitySvc = require('../../services/activity');
const supplementSvc = require('../../services/supplement');
const guidanceSvc = require('../../services/guidance');

const REVIEW_LABELS = {
  draft: '草稿',
  pending_review: '审核中',
  accepted: '已承接',
  rejected: '已拒绝',
  need_more: '待补充'
};
const CLOSE_LABELS = { open: '进行中', closed: '已关闭', cancelled: '已取消' };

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

Page({
  data: {
    loading: false,
    saving: false,
    activities: [],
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
    externalContact: '',
    mediaUsage: '',
    attachmentNote: '',
    guidanceTypes: [],
    guidanceTypeIndex: -1,
    guidanceTypeId: '',
    guidanceTypeLabel: '',
    // R17：重大变更复核表单（仅可改需复核的字段）
    majorEditingId: '',
    majorTime: '',
    majorPlace: '',
    majorForm: '',
    majorRequirement: '',
    majorDeadline: '',
    majorReason: ''
  },

  onShow() {
    this.load();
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

      // CR001-FR-006：行政按统一类型选择；无权限时保持空列表，不影响活动加载。
      let guidanceTypes = [];
      try {
        const typeRes = await guidanceSvc.listTypes();
        guidanceTypes = typeRes.types || [];
      } catch (e) {
        if (e.code !== 'AUTH_DENIED') throw e;
      }

      this.setData({ activities, guidanceTypes });
    } catch (e) {
      wx.showToast({ title: friendly(e.code), icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onInput(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ [field]: e.detail.value });
  },

  onPickGuidanceType(e) {
    const index = Number(e.detail.value);
    const type = (this.data.guidanceTypes || [])[index];
    this.setData({
      guidanceTypeIndex: index,
      guidanceTypeId: type ? type._id : '',
      guidanceTypeLabel: type ? type.name : ''
    });
  },

  resetForm() {
    this.setData({
      editingId: '',
      name: '',
      form: '',
      time: '',
      place: '',
      host: '',
      mediaRequirement: '',
      shootingFocus: '',
      deliverDeadline: '',
      externalContact: '',
      mediaUsage: '',
      attachmentNote: '',
      guidanceTypeId: '',
      guidanceTypeIndex: -1,
      guidanceTypeLabel: ''
    });
  },

  onNew() {
    this.resetForm();
  },

  onEdit(e) {
    const id = e.currentTarget.dataset.id;
    const a = this.data.activities.find((x) => x._id === id);
    if (!a) return;
    this.setData({
      editingId: id,
      name: a.name || '',
      form: a.form || '',
      time: a.time || '',
      place: a.place || '',
      host: a.host || '',
      mediaRequirement: a.mediaRequirement || '',
      shootingFocus: a.shootingFocus || '',
      deliverDeadline: a.deliverDeadline || '',
      externalContact: a.externalContact || '',
      mediaUsage: a.mediaUsage || '',
      attachmentNote: a.attachmentNote || '',
      guidanceTypeId: a.guidanceTypeId || '',
      guidanceTypeIndex: (this.data.guidanceTypes || []).findIndex(
        (t) => t._id === a.guidanceTypeId
      ),
      guidanceTypeLabel: (this.data.guidanceTypes || []).find((t) => t._id === a.guidanceTypeId)
        ? (this.data.guidanceTypes || []).find((t) => t._id === a.guidanceTypeId).name
        : ''
    });
  },

  async onSave() {
    const d = this.data;
    if (!d.name || !d.form || !d.time || !d.place || !d.host || !d.mediaRequirement) {
      wx.showToast({ title: '请填写必填项', icon: 'none' });
      return;
    }
    const fields = {
      name: d.name,
      form: d.form,
      time: d.time,
      place: d.place,
      host: d.host,
      mediaRequirement: d.mediaRequirement,
      shootingFocus: d.shootingFocus,
      deliverDeadline: d.deliverDeadline,
      externalContact: d.externalContact,
      mediaUsage: d.mediaUsage,
      attachmentNote: d.attachmentNote,
      guidanceTypeId: d.guidanceTypeId || null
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
    this.setData({
      majorEditingId: id,
      majorTime: a.time || '',
      majorPlace: a.place || '',
      majorForm: a.form || '',
      majorRequirement: a.mediaRequirement || '',
      majorDeadline: a.deliverDeadline || '',
      majorReason: ''
    });
  },

  onCancelMajorChange() {
    this.setData({ majorEditingId: '', majorReason: '' });
  },

  async onSubmitMajorChange() {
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
    try {
      await activitySvc.submitMajorChange(d.majorEditingId, before, after, reason);
      wx.showToast({ title: '已提交复核', icon: 'success' });
      this.setData({ majorEditingId: '', majorReason: '' });
      this.load();
    } catch (err) {
      wx.showToast({ title: friendly(err.code), icon: 'none' });
    }
  },

  goReview() {
    wx.navigateTo({ url: '/pages/review/review' });
  },

  goAdmin() {
    wx.navigateTo({ url: '/pages/admin/admin' });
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
        const types = this.data.guidanceTypes || [];
        const create = async (gType) => {
          try {
            await supplementSvc.createSupplement(id, requirement, gType);
            wx.showToast({ title: '已录入补充需求', icon: 'success' });
            this.load();
          } catch (err) {
            wx.showToast({ title: friendly(err.code), icon: 'none' });
          }
        };
        if (!types.length) {
          create(null);
          return;
        }
        // CR001-FR-006：补充默认沿用原活动类型，也可选择其他类型。
        wx.showActionSheet({
          itemList: types.map((t) => t.name).concat(['沿用原活动类型']),
          success: (pick) => {
            const gType = pick.tapIndex < types.length ? types[pick.tapIndex]._id : null;
            create(gType);
          }
        });
      }
    });
  },

  onAcceptSupplement(e) {
    const id = e.currentTarget.dataset.id;
    const a = this.data.activities.find((x) => x._id === id);
    if (!a) return;
    wx.showModal({
      title: '承接补充需求',
      content: '确认承接并发布补充任务？',
      editable: true,
      placeholderText: '任务名称，如 补充摄影',
      success: async (r) => {
        if (!r.confirm) return;
        const name = (r.content || '').trim();
        if (!name) {
          wx.showToast({ title: '请填写任务名称', icon: 'none' });
          return;
        }
        try {
          await supplementSvc.acceptSupplement(id, {
            name,
            category: 'photo',
            deliverables: ['photo'],
            mode: 'assigned',
            quota: 1
          });
          wx.showToast({ title: '已承接并发布', icon: 'success' });
          this.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
      }
    });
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
});
