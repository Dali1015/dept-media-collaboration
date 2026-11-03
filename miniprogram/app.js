const cloudService = require('./services/cloud');

App({
  onLaunch() {
    // 006：环境在启动时锁定一次；云初始化只由 services/cloud.js 封装层完成（失败关闭）。
    const ctx = cloudService.init();
    this.globalData.environment = { profile: ctx.profile, ok: ctx.ok, offline: !!ctx.offline };
  },

  globalData: {
    // 页面间业务导航参数；身份由 session-state 在本次进程内管理，不保存 openid。
    // environment：仅环境用途标识（不含环境 ID），供后续界面标识使用。
  }
});
