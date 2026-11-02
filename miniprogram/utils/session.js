const auth = require('../services/auth');
const { homePath } = require('./navigation');

function remember(profile) {
  const app = getApp();
  app.globalData = app.globalData || {};
  app.globalData.session = profile;
}

function syncTabs(page, profile) {
  const tab = page.getTabBar && page.getTabBar();
  if (tab && tab.sync) tab.sync(profile, page.route);
}

function goHome() {
  const profile = (getApp().globalData || {}).session;
  const url = homePath(profile);
  if (url) wx.switchTab({ url });
  else wx.reLaunch({ url: '/pages/login/login' });
}

function openTaskActivity(activityId) {
  getApp().globalData.pendingTaskActivityId = activityId;
  wx.switchTab({ url: '/pages/tasks/tasks' });
}

// 每次显示都重新取服务端身份；缓存只用于导航，不能使页面通过校验。
function withGuard(capability, definition) {
  const initial = definition.data || {};
  const originalShow = definition.onShow;
  const originalHide = definition.onHide;
  const originalRefresh = definition.onPullDownRefresh;
  return {
    ...definition,
    data: {
      ...initial,
      sessionReady: false,
      accessAllowed: false,
      capabilities: {},
      currentMemberId: '',
      accessMessage: ''
    },
    async onShow() {
      const generation = (this.sessionGeneration || 0) + 1;
      this.sessionGeneration = generation;
      this.setData({
        ...JSON.parse(JSON.stringify(initial)),
        sessionReady: false,
        accessAllowed: false,
        capabilities: {},
        currentMemberId: ''
      });
      syncTabs(this, null);
      try {
        const profile = await auth.profile();
        if (generation !== this.sessionGeneration) return;
        remember(profile);
        const allowed = !!profile.capabilities[capability];
        this.setData({
          capabilities: profile.capabilities,
          currentMemberId: profile.memberId,
          accessAllowed: allowed,
          accessMessage: allowed ? '' : '当前身份无权使用此页面'
        });
        syncTabs(this, profile);
        if (allowed && originalShow) await originalShow.call(this);
        if (generation === this.sessionGeneration) this.setData({ sessionReady: true });
      } catch (error) {
        if (generation !== this.sessionGeneration) return;
        remember(null);
        this.setData({
          sessionReady: true,
          accessAllowed: false,
          capabilities: {},
          accessMessage: '身份确认失败，请重新登录或稍后重试'
        });
        if (['AUTH_NOT_BOUND', 'AUTH_DISABLED'].indexOf(error.code) >= 0)
          wx.reLaunch({ url: '/pages/login/login' });
      }
    },
    onHide() {
      this.sessionGeneration = (this.sessionGeneration || 0) + 1;
      this.setData({ sessionReady: false, accessAllowed: false, issuedToken: '' });
      if (originalHide) originalHide.call(this);
    },
    onPullDownRefresh() {
      if (this.data.sessionReady && this.data.accessAllowed && originalRefresh)
        return originalRefresh.call(this);
      wx.stopPullDownRefresh();
    },
    goHome
  };
}

module.exports = { withGuard, remember, goHome, openTaskActivity };
