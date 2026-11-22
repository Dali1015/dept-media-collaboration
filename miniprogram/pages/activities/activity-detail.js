const session = require('../../utils/session');
const activitySvc = require('../../services/activity');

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

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限查看',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INTERNAL: '加载失败，请重试'
  };
  return map[code] || '加载失败，请重试';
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

Page(
  session.withGuard('viewActivities', {
    data: {
      loading: false,
      activity: null,
      reviewLabel: '',
      closeLabel: '',
      majorDiffs: [],
      canArrangeTasks: false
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

    async load() {
      if (!this.activityId) {
        this.setData({ loading: false, activity: null, majorDiffs: [], canArrangeTasks: false });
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
        this.setData({
          activity,
          reviewLabel: activity
            ? REVIEW_LABELS[activity.reviewStatus] || activity.reviewStatus
            : '',
          closeLabel: activity ? CLOSE_LABELS[activity.closeStatus] || activity.closeStatus : '',
          majorDiffs,
          canArrangeTasks
        });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
        this.setData({ activity: null, majorDiffs: [], canArrangeTasks: false });
      } finally {
        this.setData({ loading: false });
      }
    },

    goTaskWorkspace() {
      if (this.activityId) session.openTaskActivity(this.activityId);
    }
  })
);
