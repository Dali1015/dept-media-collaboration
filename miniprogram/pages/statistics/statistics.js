const session = require('../../utils/session');
const statSvc = require('../../services/stat');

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

Page(
  session.withGuard('viewStats', {
    data: {
      loading: false,
      hasStats: false,
      month: currentMonth(),
      staffOnly: false,
      activities: null,
      tasks: null,
      completionRate: null,
      participation: { pairs: 0, members: 0 },
      rateText: ''
    },

    onLoad() {
      this.setData({ month: currentMonth() });
    },

    onShow() {
      return this.load();
    },

    onPullDownRefresh() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    onMonthChange(e) {
      this.setData({ month: e.detail.value });
      this.load();
    },

    onPrevMonth() {
      this.setData({ month: shiftMonth(this.data.month, -1) });
      this.load();
    },

    onNextMonth() {
      this.setData({ month: shiftMonth(this.data.month, 1) });
      this.load();
    },

    async load() {
      this.setData({ loading: true });
      try {
        const res = await statSvc.queryStats(this.data.month || undefined);
        const staffOnly = res.activities === null;
        let rateText = '';
        const cr = res.completionRate;
        if (!staffOnly && cr) {
          rateText = cr.denominator
            ? cr.completed + ' / ' + cr.denominator + '（' + cr.rate + '%）'
            : '无可统计任务';
        }
        this.setData({
          hasStats: true,
          staffOnly,
          activities: res.activities,
          tasks: res.tasks,
          completionRate: cr,
          participation: res.participation || { pairs: 0, members: 0 },
          rateText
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
