/**
 * 数据集合初始化清单与安全规则声明（T011）。
 * 集合清单来自 data-model.md；安全规则为「仅云函数可读写、禁止小程序客户端直连」（S1、NFR-001、宪章 IV）。
 * 实际集合与安全规则由微信开发者工具在部署时创建；本文件供部署脚本与契约测试引用。
 */

const { COLLECTIONS } = require('./constants');

// 每个集合的安全规则：客户端 read/write 均 false，仅云函数（受信任服务端）可访问。
function buildSecurityRules() {
  const rules = {};
  COLLECTIONS.forEach((c) => {
    rules[c] = { read: false, write: false };
  });
  return rules;
}

function listCollections() {
  return COLLECTIONS.slice();
}

/**
 * 初始化说明（供部署脚本打印）。集合默认不存在时由云函数首个 add 自动创建；
 * 安全规则须在控制台每条集合上按 buildSecurityRules() 结果设置。
 */
function describeSetup() {
  return {
    collections: COLLECTIONS,
    securityRules: buildSecurityRules(),
    note: '所有集合的客户端读写权限必须设为 false（仅云函数可读写）。'
  };
}

module.exports = { listCollections, buildSecurityRules, describeSetup };
