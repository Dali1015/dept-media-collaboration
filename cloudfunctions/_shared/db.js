/**
 * 云数据库初始化与统一存储接口（T005）。
 * expose：真实 wx-server-sdk 数据库 + 事务封装 + 与测试 fake-store 同构的存储接口。
 * 业务处理层只依赖 store 接口（get/find/insert/update/updateWhere/runTransaction），
 * 便于在测试中用内存实现替换（宪章 VII）。
 */

const cloud = require('wx-server-sdk');

function initCloud(env) {
  if (!cloud.__inited) {
    cloud.init({ env: env || cloud.DYNAMIC_CURRENT_ENV });
    cloud.__inited = true;
  }
  return cloud;
}

function getDatabase(env) {
  initCloud(env);
  return cloud.database();
}

/** callFunction 范式下由微信平台注入的调用方 openid（可信来源）。 */
function getCallerOpenid(env) {
  initCloud(env);
  const ctx = cloud.getWXContext();
  return ctx ? ctx.OPENID : null;
}

/**
 * 由数据库驱动（db 或事务对象 t）构造统一 store。
 * 驱动需提供 collection(name) 与（可选）runTransaction。
 */
function makeStore(driver) {
  const col = (n) => driver.collection(n);
  const now = () => new Date();

  async function get(name, id) {
    if (!id) return null;
    try {
      const r = await col(name).doc(id).get();
      return r && r.data ? r.data : null;
    } catch (e) {
      return null;
    }
  }

  async function find(name, query) {
    const r = await col(name).where(query || {}).get();
    return r && r.data ? r.data : [];
  }

  async function findOne(name, query) {
    const list = await find(name, query);
    return list.length ? list[0] : null;
  }

  async function insert(name, doc) {
    const t = now();
    const data = Object.assign({}, doc, { createdAt: t, updatedAt: t });
    const r = await col(name).add({ data });
    return Object.assign({ _id: r._id }, data);
  }

  async function update(name, id, patch) {
    await col(name).doc(id).update({ data: Object.assign({}, patch, { updatedAt: now() }) });
  }

  /** 条件原子更新（并发关键路径：认领名额、凭证消耗）。返回受影响文档数。 */
  async function updateWhere(name, query, patch) {
    const r = await col(name).where(query).update({ data: Object.assign({}, patch, { updatedAt: now() }) });
    return r && r.stats ? r.stats.updated : 0;
  }

  async function runTransaction(fn) {
    return driver.runTransaction(async (t) => fn(makeStore(t)));
  }

  return { get, find, findOne, insert, update, updateWhere, runTransaction };
}

module.exports = { cloud, initCloud, getDatabase, getCallerOpenid, makeStore };