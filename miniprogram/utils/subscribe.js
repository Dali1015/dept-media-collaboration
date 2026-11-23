/**
 * 微信一次性订阅消息预留配置口与静默降级封装。
 * 模板 ID 留空或当前环境不支持时静默跳过，绝不报错或阻塞业务提交流程。
 */

const STORAGE_KEY = 'subscribe.templateIds';

const DEFAULT_TEMPLATE_IDS = {
  joinReview: '',
  activityReview: '',
  taskUpdate: '',
  deliveryReview: ''
};

function getTemplateIds() {
  const merged = Object.assign({}, DEFAULT_TEMPLATE_IDS);
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const saved = wx.getStorageSync(STORAGE_KEY);
      if (saved && typeof saved === 'object') {
        Object.keys(DEFAULT_TEMPLATE_IDS).forEach((k) => {
          if (typeof saved[k] === 'string' && saved[k].trim()) merged[k] = saved[k].trim();
        });
      }
    }
  } catch (e) {
    // 读取本地配置失败时保持默认空配置
  }
  return merged;
}

function requestSubscribe(scenes) {
  const list = Array.isArray(scenes) ? scenes : [scenes];
  const map = getTemplateIds();
  const tmplIds = list
    .map((k) => map[k])
    .filter((id, idx, arr) => id && arr.indexOf(id) === idx)
    .slice(0, 3);

  if (
    !tmplIds.length ||
    typeof wx === 'undefined' ||
    typeof wx.requestSubscribeMessage !== 'function'
  ) {
    return Promise.resolve({ skipped: true, configured: !!tmplIds.length });
  }

  return new Promise((resolve) => {
    try {
      wx.requestSubscribeMessage({
        tmplIds,
        success: (res) => resolve({ skipped: false, ok: true, res }),
        fail: () => resolve({ skipped: false, ok: false })
      });
    } catch (e) {
      resolve({ skipped: true, ok: false });
    }
  });
}

module.exports = { DEFAULT_TEMPLATE_IDS, getTemplateIds, requestSubscribe };
