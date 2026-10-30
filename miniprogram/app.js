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
    // 登录态由云函数 auth.login 判定并缓存于本地，不在此明文保存 openid
    memberId: null,
    roles: []
  }
});
