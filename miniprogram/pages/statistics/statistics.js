const session = require('../../utils/session');
const statSvc = require('../../services/stat');
const haptics = require('../../utils/haptics');

const CATEGORY_LABELS = {
  photo: '摄影',
  video: '摄像',
  editing: '剪辑',
  composite: '整体小组'
};
const STATUS_LABELS = {
  pending_arrange: '待安排',
  pending_exec: '待执行',
  executing: '执行中',
  pending_review: '待负责人审核',
  director_review: '负责人初审中',
  teacher_review_pending: '待老师终审',
  done: '已完成',
  returned: '已退回'
};

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}
function currentMonth() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}
function shiftMonth(monthStr, delta) {
  const parts = String(monthStr || currentMonth()).split('-');
  const y = Number(parts[0]) || new Date().getFullYear();
  const m = (Number(parts[1]) || 1) - 1 + delta;
  const d = new Date(y, m, 1);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}

function decorateArchive(archive) {
  if (!archive) return { personalArchive: null, archiveCategoryBars: [] };
  const cats = archive.categories || {};
  const maxCat = Math.max(
    1,
    cats.photo || 0,
    cats.video || 0,
    cats.editing || 0,
    cats.composite || 0
  );
  const archiveCategoryBars = ['photo', 'video', 'editing', 'composite'].map((key) => ({
    key,
    label: CATEGORY_LABELS[key],
    count: cats[key] || 0,
    percent: Math.round(((cats[key] || 0) / maxCat) * 100)
  }));
  const recentTasks = (archive.recentTasks || []).map((t) => ({
    ...t,
    categoryLabel: CATEGORY_LABELS[t.category] || t.category || '拍摄',
    statusLabel: STATUS_LABELS[t.status] || t.status || ''
  }));
  return {
    personalArchive: { ...archive, recentTasks },
    archiveCategoryBars
  };
}

Page(
  session.withGuard('viewStats', {
    data: {
      loading: false,
      hasStats: false,
      month: currentMonth(),
      isCurrentMonth: true,
      staffOnly: false,
      activities: null,
      tasks: null,
      completionRate: null,
      participation: { pairs: 0, members: 0 },
      rateText: '',
      ringDeg: 0,
      rateDeltaText: '',
      rateDeltaTone: '',
      trendBars: [],
      personalArchive: null,
      archiveCategoryBars: []
    },

    onLoad() {
      const m = currentMonth();
      this.setData({ month: m, isCurrentMonth: true });
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    setMonthAndLoad(month) {
      this.setData({ month, isCurrentMonth: month >= currentMonth() });
      this.load();
    },

    onMonthChange(e) {
      haptics.light();
      this.setMonthAndLoad(e.detail.value);
    },

    onPrevMonth() {
      haptics.light();
      this.setMonthAndLoad(shiftMonth(this.data.month, -1));
    },

    onNextMonth() {
      if (this.data.isCurrentMonth) return;
      haptics.light();
      const next = shiftMonth(this.data.month, 1);
      const cur = currentMonth();
      this.setMonthAndLoad(next > cur ? cur : next);
    },

    onResetCurrentMonth() {
      haptics.light();
      this.setMonthAndLoad(currentMonth());
    },

    goTaskDetail(e) {
      const id = e.currentTarget.dataset.id;
      if (id) wx.navigateTo({ url: '/pages/tasks/task-detail?id=' + id });
    },

    onCopyPersonalBrief() {
      const arch = this.data.personalArchive;
      if (!arch || !wx.setClipboardData) return;
      const lines = [
        '【融媒体中心个人拍摄参与简报】',
        '统计月份：' + this.data.month,
        '本月参与任务：' + (arch.monthPairs || 0) + ' 项',
        '累计参与：' +
          (arch.totalTasks || 0) +
          ' 项（已完成 ' +
          (arch.completedTasks || 0) +
          ' 项）',
        '担任交付责任人：' + (arch.deliverOwnerCount || 0) + ' 次'
      ];
      if (arch.recentTasks && arch.recentTasks.length) {
        lines.push('近期参与记录：');
        arch.recentTasks.slice(0, 8).forEach((t, idx) => {
          const prefix = t.activityName ? t.activityName + ' - ' : '';
          lines.push(idx + 1 + '. ' + prefix + t.name + '（' + t.statusLabel + '）');
        });
      }
      wx.setClipboardData({
        data: lines.join('\n'),
        success: () => {
          haptics.medium();
          wx.showToast({ title: '已复制个人工作简报', icon: 'success' });
        }
      });
    },

    async load() {
      this.setData({ loading: true });
      try {
        const month = this.data.month || currentMonth();
        const res = await statSvc.queryStats(month);
        const staffOnly = res.activities === null;
        let rateText = '';
        let ringDeg = 0;
        let rateDeltaText = '';
        let rateDeltaTone = '';
        const cr = res.completionRate;
        if (!staffOnly && cr) {
          rateText = cr.denominator
            ? cr.completed + ' / ' + cr.denominator + '（' + cr.rate + '%）'
            : '无可统计任务';
          ringDeg = cr.denominator ? Math.round(((cr.rate || 0) / 100) * 360) : 0;
          const prev = res.prevMonth;
          if (prev && typeof prev.rateDelta === 'number') {
            if (prev.rateDelta > 0) {
              rateDeltaText = '较上月 +' + prev.rateDelta + '%';
              rateDeltaTone = 'up';
            } else if (prev.rateDelta < 0) {
              rateDeltaText = '较上月 ' + prev.rateDelta + '%';
              rateDeltaTone = 'down';
            } else {
              rateDeltaText = '较上月持平';
              rateDeltaTone = 'flat';
            }
          }
        }
        const rawTrend = Array.isArray(res.trend) ? res.trend : [];
        const maxTasks = rawTrend.reduce((m, item) => Math.max(m, item.tasks || 0), 1);
        const trendBars = rawTrend.map((item) => ({
          ...item,
          isCurrent: item.month === month,
          heightPct: item.tasks ? Math.max(12, Math.round((item.tasks / maxTasks) * 100)) : 6
        }));
        const { personalArchive, archiveCategoryBars } = decorateArchive(res.personalArchive);

        this.setData({
          hasStats: true,
          isCurrentMonth: month >= currentMonth(),
          staffOnly,
          activities: res.activities,
          tasks: res.tasks,
          completionRate: cr,
          participation: res.participation || { pairs: 0, members: 0 },
          rateText,
          ringDeg,
          rateDeltaText,
          rateDeltaTone,
          trendBars,
          personalArchive,
          archiveCategoryBars
        });
      } catch (e) {
        wx.showToast({
          title: e.code === 'AUTH_DENIED' ? '无权限查看统计' : '加载失败，请重试',
          icon: 'none'
        });
      } finally {
        this.setData({ loading: false });
      }
    }
  })
);
