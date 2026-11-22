/**
 * 云数据库初始化与统一存储接口（T005）。
 * expose：真实 wx-server-sdk 数据库 + 事务封装 + 与测试 fake-store 同构的存储接口。
 * 业务处理层只依赖 store 接口（get/find/insert/update/updateWhere/runTransaction），
 * 便于在测试中用内存实现替换（宪章 VII）。
 */

// 延迟加载 wx-server-sdk：生产入口需要，单元测试可直接验证存储适配层（R02）。
let sdk = null;
function getSdk() {
  if (!sdk) sdk = require('wx-server-sdk');
  return sdk;
}

/**
 * 006：SDK 只初始化到 DYNAMIC_CURRENT_ENV（当前请求所在环境）；拒绝任何显式 env 覆盖，
 * 防止代码把请求导向另一个环境（ENV-004/005）。
 */
function rejectOverride(env) {
  if (env !== undefined) throw new Error('explicit cloud env override is not allowed');
}

function initCloud(env) {
  rejectOverride(env);
  const cloud = getSdk();
  if (!cloud.__inited) {
    cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
    cloud.__inited = true;
  }
  return cloud;
}

function getDatabase(env) {
  initCloud(env);
  return getSdk().database();
}

/** callFunction 范式下由微信平台注入的调用方 openid（可信来源）。 */
function getCallerOpenid(env) {
  initCloud(env);
  const ctx = getSdk().getWXContext();
  return ctx ? ctx.OPENID : null;
}

/** 每次请求内读取平台注入的实际环境 ID（不缓存到模块外）。 */
function getRequestEnv() {
  initCloud();
  const ctx = getSdk().getWXContext();
  return ctx && typeof ctx.ENV === 'string' ? ctx.ENV : '';
}

/**
 * 由数据库驱动（db 或事务对象 t）构造统一 store。
 * 驱动需提供 collection(name) 与（可选）runTransaction。
 */
function makeStore(driver, opts) {
  const transactional = !!(opts && opts.transactional);
  const col = (n) => driver.collection(n);
  // R2：时钟可注入（测试用固定时钟），默认取当前时间。
  const now = (opts && opts.now) || (() => new Date());
  const assertNotTransactional = (op) => {
    if (transactional) {
      throw new Error('transaction supports doc operations only, not ' + op);
    }
  };

  function isNotFoundError(e) {
    if (!e) return false;
    if (e.errCode === -502005 || e.code === 'DOCUMENT_NOT_EXIST') return true;
    const msg = String(e.errMsg || e.message || e);
    return /not exist|does not exist|not found/i.test(msg);
  }

  async function get(name, id) {
    if (!id) return null;
    try {
      const r = await col(name).doc(id).get();
      return r && r.data ? r.data : null;
    } catch (e) {
      if (isNotFoundError(e)) return null;
      throw e;
    }
  }

  // R14：云数据库 get 默认只返回首批 100 条；统一分页拉全，避免统计/关闭判断漏数据。
  const PAGE_SIZE = 100;
  const MAX_PAGES = 50;

  async function find(name, query) {
    assertNotTransactional('where query');
    const out = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      let q = col(name).where(query || {});
      if (typeof q.skip === 'function') q = q.skip(page * PAGE_SIZE);
      if (typeof q.limit === 'function') q = q.limit(PAGE_SIZE);
      const r = await q.get();
      const batch = r && r.data ? r.data : [];
      for (const d of batch) out.push(d);
      if (batch.length < PAGE_SIZE) return out;
    }
    return out;
  }

  async function findOne(name, query) {
    assertNotTransactional('where query');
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
    await col(name)
      .doc(id)
      .update({ data: Object.assign({}, patch, { updatedAt: now() }) });
  }

  async function remove(name, id) {
    if (!id) return 0;
    const r = await col(name).doc(id).remove();
    return r && r.stats && typeof r.stats.removed === 'number' ? r.stats.removed : 1;
  }

  /**
   * 以指定 ID 写入完整文档（不存在则创建）。事务内唯一允许的“插入”方式。
   * R2：覆盖已有文档时保留原 createdAt（调用方未显式给出时先按 ID 读一次）。
   */
  async function setDoc(name, id, doc) {
    const t = now();
    const data = Object.assign({}, doc);
    if (!data.createdAt) {
      const prev = await get(name, id);
      data.createdAt = (prev && prev.createdAt) || t;
    }
    data.updatedAt = t;
    await col(name).doc(id).set({ data });
    return Object.assign({ _id: id }, data);
  }

  /** 条件更新仅供事务外的批量修正使用；事务内禁止 where。返回受影响文档数。 */
  async function updateWhere(name, query, patch) {
    assertNotTransactional('where update');
    const r = await col(name)
      .where(query)
      .update({ data: Object.assign({}, patch, { updatedAt: now() }) });
    return r && r.stats ? r.stats.updated : 0;
  }

  /** 云函数服务端专用：创建集合（集合已存在时报错，由调用方忽略）。 */
  async function createCollection(name) {
    if (typeof driver.createCollection === 'function') {
      return driver.createCollection(name);
    }
    return null;
  }

  async function runTransaction(fn) {
    return driver.runTransaction(async (t) =>
      fn(makeStore(t, { transactional: true, now: opts && opts.now }))
    );
  }

  return {
    get,
    find,
    findOne,
    insert,
    update,
    remove,
    setDoc,
    updateWhere,
    createCollection,
    runTransaction
  };
}

module.exports = { getSdk, initCloud, getDatabase, getCallerOpenid, getRequestEnv, makeStore };
