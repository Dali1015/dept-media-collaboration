const session = require('../../utils/session');
const activitySvc = require('../../services/activity');
const supplementSvc = require('../../services/supplement');
const haptics = require('../../utils/haptics');
const subscribe = require('../../utils/subscribe');
const workflowKit = require('../../utils/workflow-kit');

const REVIEW_LABELS = {
  draft: '草稿',
  pending_review: '审核中',
  accepted: '已承接',
  rejected: '已拒绝',
  need_more: '待补充'
};
const CLOSE_LABELS = { open: '进行中', closed: '已关闭', cancelled: '已取消' };
const FIELD_LABELS = {
  time: '活动时间',
  place: '活动地点',
  form: '活动形式',
  mediaRequirement: '影像需求',
  deliverDeadline: '交付截止'
};
const REASON_PRESETS = [
  '活动时间或地点信息不完整',
  '影像需求范围不明确，请补充',
  '当天已有重点拍摄档期冲突',
  '需补充现场对接人联系方式'
];

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限查看或操作',
    AUTH_NOT_BOUND: '尚未登录',
    ACT_BAD_STATE: '当前状态不可操作',
    ACT_NOT_EDITABLE: '当前状态不可编辑',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

function buildDiffs(req) {
  if (!req || !req.after) return [];
  const before = req.before || {};
  return Object.keys(req.after).map((k) => ({
    key: k,
    label: FIELD_LABELS[k] || k,
    oldVal: before[k] || '（未填写）',
    newVal: req.after[k] || '（已清空）'
  }));
}

function buildFlowSteps(a) {
  if (!a) return [];
  const review = a.reviewStatus;
  const close = a.closeStatus;
  const s1 = review === 'draft' ? 'current' : 'done';
  let s2 = 'pending';
  if (review === 'pending_review') s2 = 'current';
  else if (review === 'rejected' || review === 'need_more') s2 = 'danger';
  else if (review === 'accepted') s2 = 'done';

  let s3 = 'pending';
  if (close === 'closed') s3 = 'done';
  else if (review === 'accepted' && close === 'open') s3 = 'current';

  let s4 = 'pending';
  if (close === 'closed') s4 = 'done';
  else if (close === 'cancelled') s4 = 'danger';

  return [
    { label: '录入草稿', state: s1 },
    {
      label: review === 'rejected' ? '已拒绝' : review === 'need_more' ? '待补充' : '审核承接',
      state: s2
    },
    { label: '拍摄执行', state: s3 },
    { label: close === 'cancelled' ? '已取消' : '完结归档', state: s4 }
  ];
}

Page(
  session.withGuard('viewActivities', {
    data: {
      loading: false,
      submitting: false,
      activity: null,
      reviewLabel: '',
      closeLabel: '',
      flowSteps: [],
      decisionTone: 'warn',
      majorDiffs: [],
      canArrangeTasks: false,
      contactPhones: [],
      reasonPresets: REASON_PRESETS,
      decisionSheetOpen: false,
      decisionKind: '',
      decisionAction: '',
      decisionTitle: '',
      decisionReason: '',
      supplementSheetOpen: false,
      supplementRequirement: '',
      cancelSheetOpen: false,
      cancelReason: ''
    },

    onLoad(options) {
      this.activityId = (options && options.id) || '';
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    async load() {
      if (!this.activityId) {
        this.setData({
          loading: false,
          activity: null,
          flowSteps: [],
          majorDiffs: [],
          canArrangeTasks: false,
          contactPhones: []
        });
        return;
      }
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities({ _id: this.activityId });
        const activity = (res.activities || [])[0] || null;
        const majorDiffs =
          activity && activity.majorChangeStatus === 'major_change_pending'
            ? buildDiffs(activity.majorChangeRequest)
            : [];
        const canArrangeTasks = !!(
          activity &&
          this.data.capabilities.manageTasks &&
          activity.closeStatus === 'open' &&
          (activity.reviewStatus === 'accepted' ||
            (activity.type === 'supplement' && activity.reviewStatus === 'pending_review'))
        );
        const latestDecision = activity && activity.latestDecision;
        const decisionTone =
          latestDecision &&
          (latestDecision.decision === 'reject' || latestDecision.decision === 'rejected')
            ? 'danger'
            : 'warn';
        const contactPhones = workflowKit.extractPhones(activity && activity.externalContact);
        this.setData({
          activity,
          reviewLabel: activity
            ? REVIEW_LABELS[activity.reviewStatus] || activity.reviewStatus
            : '',
          closeLabel: activity ? CLOSE_LABELS[activity.closeStatus] || activity.closeStatus : '',
          flowSteps: buildFlowSteps(activity),
          decisionTone,
          majorDiffs,
          canArrangeTasks,
          contactPhones
        });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
        this.setData({
          activity: null,
          flowSteps: [],
          majorDiffs: [],
          canArrangeTasks: false,
          contactPhones: []
        });
      } finally {
        this.setData({ loading: false });
      }
    },

    goTaskWorkspace() {
      if (this.activityId) session.openTaskActivity(this.activityId);
    },

    onCallPhone(e) {
      const phoneNumber = e.currentTarget.dataset.phone;
      if (!phoneNumber || typeof wx.makePhoneCall !== 'function') return;
      haptics.light();
      wx.makePhoneCall({ phoneNumber });
    },

    onCopyContact() {
      const contact = this.data.activity && this.data.activity.externalContact;
      if (!contact || !wx.setClipboardData) return;
      wx.setClipboardData({
        data: contact,
        success: () => {
          haptics.light();
          wx.showToast({ title: '已复制对接信息', icon: 'success' });
        }
      });
    },

    onCopyBrief() {
      const a = this.data.activity;
      if (!a || !wx.setClipboardData) return;
      const lines = [
        '【活动对接】' + (a.name || ''),
        '时间：' + (a.time || '待定'),
        '地点：' + (a.place || '待定'),
        a.host ? '主办：' + a.host : '',
        a.mediaRequirement ? '影像需求：' + a.mediaRequirement : '',
        a.shootingFocus ? '拍摄重点：' + a.shootingFocus : '',
        a.deliverDeadline ? '交付截止：' + a.deliverDeadline : ''
      ].filter(Boolean);
      wx.setClipboardData({
        data: lines.join('\n'),
        success: () => {
          haptics.light();
          wx.showToast({ title: '已复制活动简报', icon: 'success' });
        }
      });
    },

    async onSubmitReview() {
      if (this.data.submitting || !this.activityId) return;
      this.setData({ submitting: true });
      try {
        await subscribe.requestSubscribe(['activityReview']);
        await activitySvc.submitReview(this.activityId);
        haptics.medium();
        wx.showToast({ title: '已提交审核', icon: 'success' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    async onAcceptActivity() {
      if (this.data.submitting || !this.activityId) return;
      this.setData({ submitting: true });
      try {
        await activitySvc.reviewDecision(this.activityId, 'accept');
        haptics.medium();
        await this.load();
        wx.showModal({
          title: '活动已承接',
          content: '是否立即前往任务工作台安排拍摄任务？',
          confirmText: '去排班',
          cancelText: '留在本页',
          success: (r) => {
            if (r && r.confirm) session.openTaskActivity(this.activityId);
          }
        });
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    onOpenDecision(e) {
      const decision = e.currentTarget.dataset.decision;
      this.setData({
        decisionSheetOpen: true,
        decisionKind: 'review',
        decisionAction: decision,
        decisionTitle: decision === 'reject' ? '拒绝活动申请' : '要求补充信息',
        decisionReason: ''
      });
    },

    onOpenRejectMajor() {
      this.setData({
        decisionSheetOpen: true,
        decisionKind: 'major',
        decisionAction: 'rejected',
        decisionTitle: '拒绝重大变更',
        decisionReason: ''
      });
    },

    onCloseDecision() {
      if (this.data.submitting) return;
      this.setData({ decisionSheetOpen: false, decisionReason: '' });
    },

    onPickReasonPreset(e) {
      this.setData({ decisionReason: e.currentTarget.dataset.text || '' });
    },

    onDecisionReasonInput(e) {
      this.setData({ decisionReason: e.detail.value });
    },

    async onConfirmDecision() {
      if (this.data.submitting || !this.activityId) return;
      const reason = (this.data.decisionReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写原因', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        if (this.data.decisionKind === 'major') {
          await activitySvc.reviewMajorChange(this.activityId, this.data.decisionAction, reason);
        } else {
          await activitySvc.reviewDecision(this.activityId, this.data.decisionAction, reason);
        }
        haptics.medium();
        wx.showToast({ title: '已处理', icon: 'success' });
        this.setData({ decisionSheetOpen: false, decisionReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    async onApproveMajor() {
      if (this.data.submitting || !this.activityId) return;
      const affects = this.data.majorDiffs.some(
        (d) => d.key === 'mediaRequirement' || d.key === 'deliverDeadline'
      );
      if (affects) {
        wx.showModal({
          title: '确认通过重大变更',
          content: '本次变更涉及影像需求或交付截止，通过后已完成任务将退回重审。',
          success: (r) => {
            if (r && r.confirm) this.execApproveMajor();
          }
        });
        return;
      }
      return this.execApproveMajor();
    },

    async execApproveMajor() {
      this.setData({ submitting: true });
      try {
        await activitySvc.reviewMajorChange(this.activityId, 'approved');
        haptics.medium();
        wx.showToast({ title: '已通过变更', icon: 'success' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    onOpenSupplement() {
      this.setData({ supplementSheetOpen: true, supplementRequirement: '' });
    },

    onCloseSupplement() {
      if (this.data.submitting) return;
      this.setData({ supplementSheetOpen: false, supplementRequirement: '' });
    },

    onSupplementInput(e) {
      this.setData({ supplementRequirement: e.detail.value });
    },

    async onConfirmSupplement() {
      if (this.data.submitting || !this.activityId) return;
      const req = (this.data.supplementRequirement || '').trim();
      if (!req) {
        wx.showToast({ title: '请填写补充需求', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        await supplementSvc.createSupplement(this.activityId, req);
        haptics.medium();
        wx.showToast({ title: '已录入补充需求', icon: 'success' });
        this.setData({ supplementSheetOpen: false, supplementRequirement: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    onOpenCancel() {
      this.setData({ cancelSheetOpen: true, cancelReason: '' });
    },

    onCloseCancel() {
      if (this.data.submitting) return;
      this.setData({ cancelSheetOpen: false, cancelReason: '' });
    },

    onCancelReasonInput(e) {
      this.setData({ cancelReason: e.detail.value });
    },

    async onConfirmCancel() {
      if (this.data.submitting || !this.activityId) return;
      const reason = (this.data.cancelReason || '').trim();
      this.setData({ submitting: true });
      try {
        await activitySvc.cancelActivity(this.activityId, reason || null);
        haptics.medium();
        wx.showToast({ title: '已取消活动', icon: 'success' });
        this.setData({ cancelSheetOpen: false, cancelReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    },

    onShareAppMessage() {
      const a = this.data.activity;
      return {
        title: a ? '活动对接：' + a.name + (a.time ? '（' + a.time + '）' : '') : '活动详情',
        path: '/pages/activities/activity-detail?id=' + (this.activityId || '')
      };
    }
  })
);
