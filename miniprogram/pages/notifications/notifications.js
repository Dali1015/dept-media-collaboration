const notificationSvc = require('../../services/notification');

const TYPE_LABELS = {
  task_assigned: '任务分派',
  task_claimed: '任务认领',
  exit_reviewed: '退出审批结果',
  deliverable_reviewed: '成果审核结果',
  teacher_reviewed: '老师终审结果',
  activity_cancelled: '活动取消',
  progress_anomaly: '进度异常'
};

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

function formatTime(d) {
  if (!d) return '';
  const t = new Date(d);
  return (
    t.getFullYear() +
    '-' +
    pad(t.getMonth() + 1) +
    '-' +
    pad(t.getDate()) +
    ' ' +
    pad(t.getHours()) +
    ':' +
    pad(t.getMinutes())
  );
}

function summarize(s) {
  if (!s || typeof s !== 'object') return '';
  const keys = ['taskId', 'activityId', 'reason', 'result', 'conclusion', 'anomaly', 'memberId'];
  return keys
    .filter((k) => s[k] !== undefined && s[k] !== null && s[k] !== '')
    .map((k) => k + ':' + s[k])
    .join('，');
}

Page({
  data: {
    loading: false,
    items: []
  },

  onShow() {
    this.load();
  },

  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh());
  },

  async load() {
    this.setData({ loading: true });
    try {
      const res = await notificationSvc.listNotifications();
      const items = (res.items || []).map((n) => ({
        ...n,
        typeLabel: TYPE_LABELS[n.type] || n.type,
        timeLabel: formatTime(n.createdAt),
        summaryText: summarize(n.summary)
      }));
      this.setData({ items });
    } catch (e) {
      wx.showToast({ title: '加载失败，请重试', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  }
});
