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

function friendly(code) {
  const map = {
    AUTH_DENIED: '无权限查看',
    AUTH_NOT_BOUND: '尚未登录',
    GEN_INTERNAL: '加载失败，请重试'
  };
  return map[code] || '加载失败，请重试';
}

Page(
  session.withGuard('viewActivities', {
    data: {
      loading: false,
      activity: null,
      reviewLabel: '',
      closeLabel: ''
    },

    onLoad(options) {
      this.activityId = (options && options.id) || '';
    },

    onShow() {
      return this.load();
    },

    async load() {
      if (!this.activityId) {
        this.setData({ loading: false, activity: null });
        return;
      }
      this.setData({ loading: true });
      try {
        const res = await activitySvc.listActivities({ _id: this.activityId });
        const activity = (res.activities || [])[0] || null;
        this.setData({
          activity,
          reviewLabel: activity
            ? REVIEW_LABELS[activity.reviewStatus] || activity.reviewStatus
            : '',
          closeLabel: activity ? CLOSE_LABELS[activity.closeStatus] || activity.closeStatus : ''
        });
      } catch (e) {
        wx.showToast({ title: friendly(e.code), icon: 'none' });
        this.setData({ activity: null });
      } finally {
        this.setData({ loading: false });
      }
    }
  })
);
