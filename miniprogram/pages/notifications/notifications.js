const session = require('../../utils/session');
const notificationSvc = require('../../services/notification');

const TYPE_LABELS = {
  join_pending: '新成员待审核',
  join_approved: '加入申请已通过',
  activity_submitted: '活动待审核',
  activity_reviewed: '活动审核结果',
  major_change_requested: '活动变更待复核',
  major_change_reviewed: '活动变更结果',
  exit_requested: '任务退出待审批',
  task_adjusted: '人员安排调整',
  supplement_created: '补充需求待承接',
  supplement_accepted: '补充需求已承接',
  task_assigned: '任务分派',
  task_claimed: '任务认领',
  task_published: '任务已发布',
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
  const labels = {
    accept: '已承接',
    reject: '未通过',
    need_more: '请补充信息',
    approve: '已通过',
    approved: '已批准',
    rejected: '未通过'
  };
  return [
    s.taskName || s.activityName || (s.taskId ? '相关任务' : s.activityId ? '相关活动' : ''),
    Array.isArray(s.taskNames) ? s.taskNames.join('、') : '',
    s.memberName,
    s.name,
    labels[s.decision || s.result || s.conclusion] || '',
    s.reason,
    s.anomaly
  ]
    .filter(Boolean)
    .join(' · ');
}

Page(
  session.withGuard('viewNotifications', {
    data: {
      loading: false,
      items: []
    },

    onShow() {
      return this.load();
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
  })
);
