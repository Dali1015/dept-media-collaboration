/**
 * 环境标识页脚（PM 11-03 第四轮）：底部栏页面最下方用浅灰小字显示环境名和环境 ID，
 * 供真机自测核对当前连接的环境。
 *
 * - 数据只取启动时锁定的构建目标上下文（utils/config.js）。握手通过的前提就是
 *   actualEnvId、buildTargetEnvId 都等于这里的 targetEnvId，所以显示值与握手一致。
 * - 握手只有规格 5 个字段、没有环境名，环境名按构建目标的 profile 显示（production 为「正式环境」）；不增加握手字段。
 * - 不发起任何云端调用，不硬编码环境值。
 */
const config = require('../../utils/config');

/** 正式环境显示中文名（PM 11-03 第五轮）；其他 profile 仍显示「环境 <profile>」。 */
const PROFILE_LABELS = { production: '正式环境' };

function footerText(ctx) {
  const c = ctx || {};
  const label = PROFILE_LABELS[c.profile] || '环境 ' + (c.profile || '未知');
  let envId = c.targetEnvId;
  if (!envId) envId = c.ok && c.offline ? '离线' : '未配置';
  return label + ' · ' + envId;
}

function currentContext() {
  return config.getContext() || config.lockContext(typeof wx === 'undefined' ? null : wx);
}

Component({
  data: { text: '' },
  lifetimes: {
    attached() {
      this.setData({ text: footerText(currentContext()) });
    }
  }
});

module.exports = { footerText };
