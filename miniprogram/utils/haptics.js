/**
 * 轻量触感反馈封装：仅在支持 wx.vibrateShort 的真机环境触发，静默容错。
 */
function vibrate(type) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.vibrateShort === 'function') {
      wx.vibrateShort({ type });
    }
  } catch (e) {
    // 模拟器或不支持触感的设备静默忽略
  }
}

function light() {
  vibrate('light');
}

function medium() {
  vibrate('medium');
}

module.exports = { light, medium };
