/**
 * 006：既有前端测试通过 global.wx.cloud.* 模拟云函数。Development 离线模式下 services/cloud.js
 * 不会触碰 wx.cloud，只接受显式注入的离线适配器；这里把适配器转发给各测试自己的内存模拟。
 * 环境测试（tests/environment）会删除该适配器以验证“无适配器即拒绝”。
 */
globalThis.__DEPT_OFFLINE_CLOUD__ = {
  callFunction: (options) => global.wx.cloud.callFunction(options),
  uploadFile: (options) => global.wx.cloud.uploadFile(options)
};
