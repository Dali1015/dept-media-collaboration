/**
 * 内存版 store（与 cloudfunctions/_shared/db.js 的 store 接口同构）。
 * 事务按队列串行执行并快照提交，可复现并发认领等一致性语义（NFR-003）。
 * 仅用于测试（宪章 VII）。
 */

function deepClone(x) {
  if (x instanceof Date) return new Date(x.getTime());
  if (Array.isArray(x)) return x.map(deepClone);
  if (x && typeof x === 'object') {
    const o = {};
    for (const k of Object.keys(x)) o[k] = deepClone(x[k]);
    return o;
  }
  return x;
}

function cloneData(data) {
  const out = {};
  for (const k of Object.keys(data)) {
    out[k] = new Map();
    for (const [id, doc] of data[k].entries()) out[k].set(id, deepClone(doc));
  }
  return out;
}

function match(doc, query) {
  if (!query) return true;
  for (const k of Object.keys(query)) {
    const want = query[k];
    const have = doc[k];
    if (Array.isArray(have)) {
      if (have.indexOf(want) < 0) return false;
    } else if (have !== want) {
      return false;
    }
  }
  return true;
}

function createStoreOver(data, seq, opts) {
  const transactional = !!(opts && opts.transactional);
  const assertNotTransactional = (op) => {
    if (transactional) {
      throw new Error('transaction supports doc operations only, not ' + op);
    }
  };
  function coll(name) {
    if (!data[name]) data[name] = new Map();
    return data[name];
  }
  const now = () => new Date();
  return {
    async get(name, id) {
      const m = coll(name);
      const d = m.get(id);
      return d ? deepClone(d) : null;
    },
    async find(name, query) {
      assertNotTransactional('where query');
      const m = coll(name);
      const out = [];
      for (const d of m.values()) if (match(d, query)) out.push(deepClone(d));
      return out;
    },
    async findOne(name, query) {
      assertNotTransactional('where query');
      const list = await this.find(name, query);
      return list.length ? list[0] : null;
    },
    async insert(name, doc) {
      const m = coll(name);
      const id = doc._id || 'id' + seq.n++;
      const t = now();
      const d = Object.assign({}, deepClone(doc), {
        _id: id,
        createdAt: doc.createdAt || t,
        updatedAt: t
      });
      m.set(id, d);
      return deepClone(d);
    },
    async update(name, id, patch) {
      const m = coll(name);
      const d = m.get(id);
      if (!d) return 0;
      Object.assign(d, deepClone(patch), { updatedAt: now() });
      return 1;
    },
    async remove(name, id) {
      const m = coll(name);
      return m.delete(id) ? 1 : 0;
    },
    async setDoc(name, id, doc) {
      const m = coll(name);
      const prev = m.get(id);
      const t = now();
      const createdAt = doc.createdAt || (prev && prev.createdAt) || t;
      const d = Object.assign({}, deepClone(doc), { _id: id, createdAt, updatedAt: t });
      m.set(id, d);
      return deepClone(d);
    },
    async createCollection() {
      return null; // FakeStore 集合按需创建
    },
    async updateWhere(name, query, patch) {
      assertNotTransactional('where update');
      const m = coll(name);
      let n = 0;
      for (const d of m.values()) {
        if (match(d, query)) {
          Object.assign(d, deepClone(patch), { updatedAt: now() });
          n += 1;
        }
      }
      return n;
    }
  };
}

class FakeStore {
  constructor(seed = {}) {
    this.data = {};
    this.seq = { n: 1 };
    // 预置数据
    for (const [name, docs] of Object.entries(seed)) {
      this.data[name] = new Map();
      for (const d of docs) {
        const id = d._id || 'id' + this.seq.n++;
        const t = d.createdAt || new Date();
        this.data[name].set(
          id,
          Object.assign({}, deepClone(d), { _id: id, createdAt: t, updatedAt: d.updatedAt || t })
        );
      }
    }
    this._tail = Promise.resolve();
    this.store = createStoreOver(this.data, this.seq);
  }

  get(name, id) {
    return this.store.get(name, id);
  }
  find(name, q) {
    return this.store.find(name, q);
  }
  findOne(name, q) {
    return this.store.findOne(name, q);
  }
  insert(name, d) {
    return this.store.insert(name, d);
  }
  update(name, id, p) {
    return this.store.update(name, id, p);
  }
  remove(name, id) {
    return this.store.remove(name, id);
  }
  setDoc(name, id, d) {
    return this.store.setDoc(name, id, d);
  }
  updateWhere(name, q, p) {
    return this.store.updateWhere(name, q, p);
  }
  createCollection(name) {
    return this.store.createCollection(name);
  }

  async runTransaction(fn) {
    const prev = this._tail;
    const next = prev.then(async () => {
      const snapshot = cloneData(this.data);
      const seq = { n: this.seq.n };
      const txnStore = createStoreOver(snapshot, seq, { transactional: true });
      const result = await fn(txnStore);
      this.data = snapshot;
      this.seq.n = seq.n;
      this.store = createStoreOver(this.data, this.seq);
      return result;
    });
    this._tail = next.then(
      () => {},
      () => {}
    );
    return next;
  }
}

module.exports = { FakeStore, createStoreOver, deepClone };
