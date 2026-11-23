const session = require('../../utils/session');
const activitySvc = require('../../services/activity');
const schedule = require('../../utils/schedule');
const haptics = require('../../utils/haptics');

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
    AUTH_DENIED: '无权限操作',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INVALID: '请填写原因',
    ACT_BAD_STATE: '当前状态不可操作',
    GEN_INTERNAL: '操作失败，请重试'
  };
  return map[code] || '操作失败，请重试';
}

function buildDiffItems(req) {
  if (!req || !req.after) return [];
  const before = req.before || {};
  return Object.keys(req.after).map((k) => ({
    key: k,
    label: FIELD_LABELS[k] || k,
    oldVal: before[k] || '（未填写）',
    newVal: req.after[k] || '（已清空）'
  }));
}

Page(
  session.withGuard('reviewActivities', {
    data: {
      loading: false,
      submitting: false,
      pending: [],
      majorPending: [],
      decisionSheetOpen: false,
      decisionKind: '',
      decisionId: '',
      decisionAction: '',
      decisionTitle: '',
      decisionActivityName: '',
      decisionReason: '',
      reasonPresets: REASON_PRESETS
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    noop() {},

    async load() {
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities();
        const all = res.activities || [];
        const acceptedOpen = all.filter(
          (a) => a.closeStatus === 'open' && a.reviewStatus === 'accepted'
        );
        const pending = all
          .filter(
            (a) =>
              a.type !== 'supplement' &&
              a.closeStatus === 'open' &&
              a.reviewStatus === 'pending_review'
          )
          .map((a) => ({
            ...a,
            clashes: schedule.detectClashes(a.time, acceptedOpen, a._id)
          }));
        const majorPending = all
          .filter((a) => a.majorChangeStatus === 'major_change_pending')
          .map((a) => {
            const req = a.majorChangeRequest || {};
            const diffItems = buildDiffItems(req);
            const affectsDelivery = diffItems.some(
              (d) => d.key === 'mediaRequirement' || d.key === 'deliverDeadline'
            );
            return { ...a, diffItems, affectsDelivery };
          });
        this.setData({ pending, majorPending });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    goDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (id) wx.navigateTo({ url: '/pages/activities/activity-detail?id=' + id });
    },

    async onDecide(e) {
      const { id, decision } = e.currentTarget.dataset;
      if (decision === 'accept') {
        try {
          await activitySvc.reviewDecision(id, 'accept');
          haptics.medium();
          await this.load();
          wx.showModal({
            title: '已承接活动',
            content: '是否立即前往任务工作台安排拍摄任务？',
            confirmText: '去排班',
            cancelText: '留在本页',
            success: (r) => {
              if (r && r.confirm) session.openTaskActivity(id);
            }
          });
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
        return;
      }
      const act = this.data.pending.find((a) => a._id === id);
      this.setData({
        decisionSheetOpen: true,
        decisionKind: 'review',
        decisionId: id,
        decisionAction: decision,
        decisionTitle: decision === 'reject' ? '拒绝活动申请' : '要求补充信息',
        decisionActivityName: act ? act.name : '',
        decisionReason: ''
      });
    },

    async onMajorDecide(e) {
      const { id, decision } = e.currentTarget.dataset;
      const act = this.data.majorPending.find((a) => a._id === id);
      if (decision === 'approved') {
        if (act && act.affectsDelivery) {
          wx.showModal({
            title: '确认通过重大变更',
            content: '本次变更涉及影像需求或交付截止，通过后该活动已完成的任务将退回重审。',
            success: async (r) => {
              if (!r.confirm) return;
              try {
                await activitySvc.reviewMajorChange(id, 'approved');
                haptics.medium();
                wx.showToast({ title: '已通过', icon: 'success' });
                this.load();
              } catch (err) {
                wx.showToast({ title: friendly(err.code), icon: 'none' });
              }
            }
          });
          return;
        }
        try {
          await activitySvc.reviewMajorChange(id, 'approved');
          haptics.medium();
          wx.showToast({ title: '已通过', icon: 'success' });
          this.load();
        } catch (err) {
          wx.showToast({ title: friendly(err.code), icon: 'none' });
        }
        return;
      }
      this.setData({
        decisionSheetOpen: true,
        decisionKind: 'major',
        decisionId: id,
        decisionAction: 'rejected',
        decisionTitle: '拒绝重大变更',
        decisionActivityName: act ? act.name : '',
        decisionReason: ''
      });
    },

    onCloseDecisionSheet() {
      if (this.data.submitting) return;
      this.setData({ decisionSheetOpen: false, decisionReason: '' });
    },

    onPickReasonPreset(e) {
      this.setData({ decisionReason: e.currentTarget.dataset.text || '' });
    },

    onDecisionReasonInput(e) {
      this.setData({ decisionReason: e.detail.value });
    },

    async onSubmitDecisionReason() {
      if (this.data.submitting) return;
      const reason = (this.data.decisionReason || '').trim();
      if (!reason) {
        wx.showToast({ title: '请填写原因', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        if (this.data.decisionKind === 'major') {
          await activitySvc.reviewMajorChange(
            this.data.decisionId,
            this.data.decisionAction,
            reason
          );
          wx.showToast({ title: '已拒绝变更', icon: 'success' });
        } else {
          await activitySvc.reviewDecision(this.data.decisionId, this.data.decisionAction, reason);
          wx.showToast({ title: '已处理', icon: 'success' });
        }
        haptics.medium();
        this.setData({ decisionSheetOpen: false, decisionReason: '' });
        await this.load();
      } catch (err) {
        wx.showToast({ title: friendly(err.code), icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
    }
  })
);
