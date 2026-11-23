const session = require('../../utils/session');
const notificationSvc = require('../../services/notification');
const schedule = require('../../utils/schedule');
const haptics = require('../../utils/haptics');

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

function iconOf(type) {
  if (type === 'join_pending' || type === 'join_approved') return 'members-active';
  if (type === 'activity_submitted' || type === 'major_change_requested') return 'review';
  if (
    [
      'activity_reviewed',
      'major_change_reviewed',
      'activity_cancelled',
      'supplement_created',
      'supplement_accepted'
    ].indexOf(type) >= 0
  ) {
    return 'activities-active';
  }
  if (['deliverable_reviewed', 'teacher_reviewed', 'progress_anomaly'].indexOf(type) >= 0) {
    return 'delivery';
  }
  if (
    [
      'task_assigned',
      'task_claimed',
      'task_published',
      'task_adjusted',
      'exit_requested',
      'exit_reviewed'
    ].indexOf(type) >= 0
  ) {
    return 'tasks-active';
  }
  return 'notifications-active';
}

function toneOf(n) {
  const type = n.type;
  const s = n.summary || {};
  const outcome = s.decision || s.result || s.conclusion;
  if (type === 'activity_cancelled') return 'danger';
  if (outcome === 'reject' || outcome === 'rejected' || outcome === 'failed') return 'danger';
  if (outcome === 'need_more') return 'warning';
  if (
    outcome === 'accept' ||
    outcome === 'approved' ||
    outcome === 'approve' ||
    outcome === 'passed'
  )
    return 'success';
  if (['join_approved', 'task_claimed', 'task_published'].indexOf(type) >= 0) return 'success';
  if (
    [
      'join_pending',
      'activity_submitted',
      'major_change_requested',
      'exit_requested',
      'supplement_created',
      'progress_anomaly',
      'task_adjusted'
    ].indexOf(type) >= 0
  )
    return 'warning';
  return 'info';
}

function summarize(s) {
  if (!s || typeof s !== 'object') return '';
  const labels = {
    accept: '已承接',
    reject: '未通过',
    need_more: '请补充信息',
    approve: '已通过',
    approved: '已批准',
    rejected: '未通过',
    passed: '终审通过',
    failed: '终审未通过'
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

function canNavigate(n, caps) {
  const s = n.summary || {};
  if (n.type === 'join_pending') return !!caps.manageMembers;
  if (n.type === 'activity_submitted' || n.type === 'major_change_requested')
    return !!(caps.reviewActivities || (caps.viewActivities && s.activityId));
  if (n.type === 'supplement_created') return !!(caps.manageTasks && s.activityId);
  if (n.type === 'exit_requested') return !!caps.manageTasks;
  if (
    [
      'activity_reviewed',
      'major_change_reviewed',
      'activity_cancelled',
      'supplement_accepted'
    ].indexOf(n.type) >= 0
  ) {
    return !!((caps.viewActivities && s.activityId) || caps.viewTasks);
  }
  if (['deliverable_reviewed', 'teacher_reviewed', 'progress_anomaly'].indexOf(n.type) >= 0) {
    return !!(caps.viewDelivery || s.taskId);
  }
  return !!(s.taskId || (Array.isArray(s.taskIds) && s.taskIds.length) || caps.viewTasks);
}

Page(
  session.withGuard('viewNotifications', {
    data: {
      loading: false,
      filter: 'all',
      unreadCount: 0,
      items: [],
      filteredItems: []
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    applyView(items, filterArg) {
      const filter = filterArg !== undefined ? filterArg : this.data.filter;
      const unreadCount = items.filter((n) => !n.read).length;
      const filteredItems = filter === 'unread' ? items.filter((n) => !n.read) : items;
      this.setData({ items, filter, unreadCount, filteredItems });
      session.setUnreadCount(unreadCount);
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await notificationSvc.listNotifications();
        const caps = this.data.capabilities || {};
        const items = (res.items || []).map((n) => ({
          ...n,
          read: !!n.read,
          typeLabel: TYPE_LABELS[n.type] || n.type,
          iconName: iconOf(n.type),
          tone: toneOf(n),
          timeLabel: schedule.formatRelativeTime(n.createdAt),
          summaryText: summarize(n.summary),
          canJump: canNavigate(n, caps)
        }));
        this.applyView(items);
      } catch (e) {
        wx.showToast({ title: '加载失败，请重试', icon: 'none' });
      } finally {
        this.setData({ loading: false });
      }
    },

    onFilterChange(e) {
      haptics.light();
      this.applyView(this.data.items, e.currentTarget.dataset.filter || 'all');
    },

    async onMarkAllRead() {
      if (!this.data.unreadCount) return;
      haptics.medium();
      const updated = this.data.items.map((n) => ({ ...n, read: true }));
      this.applyView(updated);
      try {
        await notificationSvc.markAllRead();
        wx.showToast({ title: '已全部设为已读', icon: 'success' });
      } catch (e) {
        this.load();
      }
    },

    onTapNotice(e) {
      const id = e.currentTarget.dataset.id;
      const item = this.data.items.find((n) => n._id === id);
      if (!item) return;

      if (!item.read) {
        const nextItems = this.data.items.map((n) => (n._id === id ? { ...n, read: true } : n));
        this.applyView(nextItems);
        notificationSvc.markRead(id).catch(() => {});
      }

      const caps = this.data.capabilities || {};
      const s = item.summary || {};
      const t = item.type;

      if (t === 'join_pending' && caps.manageMembers) {
        wx.switchTab({ url: '/pages/admin/admin' });
        return;
      }
      if ((t === 'activity_submitted' || t === 'major_change_requested') && caps.reviewActivities) {
        wx.navigateTo({ url: '/pages/review/review' });
        return;
      }
      if (t === 'supplement_created' && caps.manageTasks && s.activityId) {
        session.openTaskActivity(s.activityId);
        return;
      }
      if (t === 'exit_requested' && caps.manageTasks) {
        session.openTaskExitReview(s.activityId || '', s.taskId || '');
        return;
      }
      if (
        [
          'activity_reviewed',
          'major_change_reviewed',
          'activity_cancelled',
          'supplement_accepted'
        ].indexOf(t) >= 0
      ) {
        if (caps.viewActivities && s.activityId) {
          wx.navigateTo({ url: '/pages/activities/activity-detail?id=' + s.activityId });
          return;
        }
        if (caps.viewTasks) {
          wx.switchTab({ url: '/pages/tasks/tasks' });
          return;
        }
      }
      if (['deliverable_reviewed', 'teacher_reviewed', 'progress_anomaly'].indexOf(t) >= 0) {
        if (caps.viewDelivery) {
          wx.navigateTo({ url: '/pages/delivery/delivery' });
          return;
        }
        if (s.taskId) {
          wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + s.taskId });
          return;
        }
      }
      if (t === 'task_published') {
        if (Array.isArray(s.taskIds) && s.taskIds.length === 1) {
          wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + s.taskIds[0] });
          return;
        }
        if (caps.viewTasks) {
          wx.switchTab({ url: '/pages/tasks/tasks' });
          return;
        }
      }
      if (s.taskId) {
        wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + s.taskId });
      } else if (caps.viewActivities && s.activityId) {
        wx.navigateTo({ url: '/pages/activities/activity-detail?id=' + s.activityId });
      } else if (caps.viewTasks) {
        wx.switchTab({ url: '/pages/tasks/tasks' });
      }
    }
  })
);
