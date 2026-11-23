const auth = require('../services/auth');
const cache = require('./session-state');
const { homePath } = require('./navigation');

function syncTabs(page, profile) {
  const tab = page.getTabBar && page.getTabBar();
  const app = typeof getApp === 'function' ? getApp() : null;
  const unread = (app && app.globalData && app.globalData.unreadCount) || 0;
  if (tab && tab.sync) tab.sync(profile, page.route, unread);
}

function setUnreadCount(count) {
  const app = typeof getApp === 'function' ? getApp() : null;
  const unread = count > 0 ? count : 0;
  if (app) {
    app.globalData = app.globalData || {};
    app.globalData.unreadCount = unread;
  }
  if (typeof getCurrentPages === 'function') {
    const pages = getCurrentPages();
    const top = pages && pages[pages.length - 1];
    if (top) syncTabs(top, cache.state().profile);
  }
}

function goHome() {
  const url = homePath(cache.state().profile);
  if (url) wx.switchTab({ url });
  else wx.reLaunch({ url: '/pages/login/login' });
}

function openTaskActivity(activityId) {
  const app = getApp();
  app.globalData = app.globalData || {};
  app.globalData.pendingTaskActivityId = activityId;
  wx.switchTab({ url: '/pages/tasks/tasks' });
}

function openTaskExitReview(activityId, taskId) {
  const app = getApp();
  app.globalData = app.globalData || {};
  if (activityId) app.globalData.pendingTaskActivityId = activityId;
  if (taskId) app.globalData.pendingOpenExitTaskId = taskId;
  wx.switchTab({ url: '/pages/tasks/tasks' });
}

function refreshProfile() {
  const current = cache.state();
  if (current.pending) return current.pending;
  const revision = current.revision;
  const pending = Promise.resolve()
    .then(() => auth.profile())
    .then((profile) => {
      if (current.revision !== revision) {
        if (current.profile) return current.profile;
        const error = new Error('session changed during refresh');
        error.code = 'SESSION_SUPERSEDED';
        throw error;
      }
      cache.remember(profile);
      return profile;
    })
    .catch((error) => {
      if (current.revision !== revision && current.profile) return current.profile;
      throw error;
    })
    .finally(() => {
      if (current.pending === pending) current.pending = null;
    });
  current.pending = pending;
  return pending;
}

// 身份未知时才阻塞；已确认的界面立即显示，权限与业务数据独立刷新。
function withGuard(capability, definition) {
  const initial = definition.data || {};
  const reset = () => JSON.parse(JSON.stringify(initial));
  const apply = (page, profile) => {
    const key = cache.identityKey(profile);
    const changed = page.sessionIdentity && page.sessionIdentity !== key;
    page.sessionIdentity = key;
    page.setData({
      ...(changed || !profile ? reset() : {}),
      sessionReady: true,
      accessAllowed: !!(profile && profile.capabilities[capability]),
      capabilities: profile ? profile.capabilities : {},
      currentMemberId: profile ? profile.memberId : '',
      accessMessage: profile ? '当前身份无权使用此页面' : '身份已失效，请重新登录'
    });
    syncTabs(page, profile);
    return changed;
  };
  const load = (page) => {
    if (!page.data.accessAllowed || !definition.onShow) return Promise.resolve();
    return Promise.resolve(definition.onShow.call(page));
  };
  const handleError = (page, error) => {
    if (error.code === 'SESSION_SUPERSEDED') return;
    if (['AUTH_NOT_BOUND', 'AUTH_DISABLED', 'AUTH_DENIED'].includes(error.code)) {
      if (cache.invalidate()) wx.reLaunch({ url: '/pages/login/login' });
    } else if (!cache.state().profile && page.sessionVisible) {
      page.setData({
        sessionReady: true,
        accessAllowed: false,
        accessMessage: '身份确认失败，请稍后重试'
      });
    }
  };
  const refresh = (page) => {
    page.sessionRefresh = refreshProfile().catch((error) => handleError(page, error));
    return page.sessionRefresh;
  };
  const attach = (page) => {
    if (page.sessionUnsubscribe) return;
    page.sessionUnsubscribe = cache.subscribe((event, profile) => {
      if (event === 'stale') {
        if (page.sessionVisible) refresh(page);
        return;
      }
      // 尚未显示的新页面无需处理迟到响应；已加载的隐藏页面仍须清理撤回权限的数据。
      if (!page.sessionVisible && !page.sessionIdentity) return;
      const changed = apply(page, profile);
      if (changed && profile && page.sessionVisible)
        load(page).catch((error) => handleError(page, error));
    });
  };
  const guarded = {
    ...definition,
    data: {
      ...initial,
      sessionReady: false,
      accessAllowed: false,
      capabilities: {},
      currentMemberId: '',
      accessMessage: ''
    },
    onLoad(options) {
      attach(this);
      if (cache.state().profile) apply(this, cache.state().profile);
      if (definition.onLoad) return definition.onLoad.call(this, options);
    },
    async onShow() {
      this.sessionVisible = true;
      attach(this);
      const generation = (this.sessionGeneration || 0) + 1;
      this.sessionGeneration = generation;
      const profile = cache.state().profile;
      if (profile) {
        apply(this, profile);
        if (!cache.isFresh()) refresh(this);
        return load(this);
      }
      this.setData({ sessionReady: false, accessAllowed: false });
      try {
        const confirmed = await refreshProfile();
        if (!this.sessionVisible || generation !== this.sessionGeneration) return;
        apply(this, confirmed);
      } catch (error) {
        handleError(this, error);
        return;
      }
      return load(this);
    },
    onHide() {
      this.sessionVisible = false;
      this.sessionGeneration = (this.sessionGeneration || 0) + 1;
      if (this.data.issuedToken) this.setData({ issuedToken: '' });
      if (definition.onHide) definition.onHide.call(this);
    },
    onUnload() {
      this.sessionDestroyed = true;
      this.sessionVisible = false;
      this.sessionGeneration = (this.sessionGeneration || 0) + 1;
      if (this.sessionUnsubscribe) this.sessionUnsubscribe();
      if (definition.onUnload) definition.onUnload.call(this);
    },
    onPullDownRefresh() {
      refresh(this);
      if (this.data.accessAllowed && definition.onPullDownRefresh)
        return definition.onPullDownRefresh.call(this);
      wx.stopPullDownRefresh();
    },
    goHome
  };
  // 旧身份发出的读取请求可以完成，但不能把迟到的数据写回新身份页面。
  for (const name of ['load', 'loadMembers']) {
    if (!definition[name]) continue;
    guarded[name] = function (...args) {
      const page = this;
      const identity = cache.identityKey(cache.state().profile);
      const view = Object.create(page);
      for (const [method, value] of Object.entries(definition)) {
        if (typeof value === 'function' && !['load', 'loadMembers'].includes(method))
          view[method] = value;
      }
      view.setData = (patch, callback) => {
        if (!page.sessionDestroyed && identity === cache.identityKey(cache.state().profile))
          page.setData(patch, callback);
      };
      return definition[name].apply(view, args);
    };
  }
  return guarded;
}

module.exports = {
  withGuard,
  remember: cache.remember,
  goHome,
  openTaskActivity,
  openTaskExitReview,
  setUnreadCount
};
