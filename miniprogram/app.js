const { CLOUD_ENV } = require('./utils/config');

App({
  onLaunch() {
    if (!wx.cloud) {
      console.error('当前基础库版本过低，请使用 2.2.3 及以上基础库以使用云能力');
      return;
    }
    wx.cloud.init({
      env: CLOUD_ENV || undefined,
      traceUser: true
    });
  },

  globalData: {
    // 页面间业务导航参数；身份由 session-state 在本次进程内管理，不保存 openid。
  }
});
