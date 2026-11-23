const { tabsFor } = require('../utils/navigation');
const haptics = require('../utils/haptics');

Component({
  data: { items: [], route: '', unreadCount: 0, unreadBadge: '' },
  methods: {
    sync(profile, route, unreadCount) {
      const app = typeof getApp === 'function' ? getApp() : null;
      const rawCount =
        typeof unreadCount === 'number'
          ? unreadCount
          : (app && app.globalData && app.globalData.unreadCount) || 0;
      const unread = rawCount > 0 ? rawCount : 0;
      this.setData({
        items: tabsFor(profile),
        route: route || '',
        unreadCount: unread,
        unreadBadge: unread > 99 ? '99+' : unread > 0 ? String(unread) : ''
      });
    },
    onSelect(event) {
      const item = this.data.items[Number(event.currentTarget.dataset.index)];
      if (!item) return;
      haptics.light();
      if (this.data.route === item.pagePath) {
        if (typeof wx !== 'undefined' && typeof wx.pageScrollTo === 'function') {
          wx.pageScrollTo({ scrollTop: 0, duration: 240 });
        }
        return;
      }
      wx.switchTab({ url: '/' + item.pagePath });
    }
  }
});
