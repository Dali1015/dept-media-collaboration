/**
 * 生产存储适配层测试（R02）。
 * 锁定：事务 store 只允许 doc 级操作（get/set/update/add），where 查询与条件更新必须直接失败；
 * setDoc 使用 doc().set() 创建确定性文档。
 */

const { makeStore } = require('../../cloudfunctions/_shared/db');

function makeDriver(totalRows = 0) {
  const docs = new Map();
  const ops = [];
  function collection(name) {
    if (!docs.has(name)) docs.set(name, new Map());
    const map = docs.get(name);
    return {
      doc(id) {
        return {
          async get() {
            ops.push(['get', name, id]);
            return { data: map.get(id) || null };
          },
          async set({ data }) {
            ops.push(['set', name, id, data]);
            map.set(id, data);
            return {};
          },
          async update({ data }) {
            ops.push(['update', name, id, data]);
            const prev = map.get(id) || {};
            map.set(id, Object.assign({}, prev, data));
            return {};
          }
        };
      },
      async add({ data }) {
        const id = 'auto' + (map.size + 1);
        ops.push(['add', name, id, data]);
        map.set(id, data);
        return { _id: id };
      },
      where() {
        let skipN = 0;
        let limitN = null;
        const rows = [];
        for (let i = 0; i < totalRows; i++) rows.push({ _id: 'row' + i });
        const builder = {
          skip(n) {
            skipN = n;
            return builder;
          },
          limit(n) {
            limitN = n;
            return builder;
          },
          async get() {
            ops.push(['where-get', name, skipN, limitN]);
            const end = limitN == null ? rows.length : skipN + limitN;
            return { data: rows.slice(skipN, end) };
          },
          async update() {
            ops.push(['where-update', name]);
            return { stats: { updated: 0 } };
          }
        };
        return builder;
      }
    };
  }
  return { collection, docs, ops };
}

test('事务 store 禁止 where 查询（find/findOne）', async () => {
  const driver = makeDriver();
  const tx = makeStore(driver, { transactional: true });
  await expect(tx.find('tasks', { activityId: 'a' })).rejects.toThrow(/doc operations only/);
  await expect(tx.findOne('tasks', { activityId: 'a' })).rejects.toThrow(/doc operations only/);
});

test('事务 store 禁止条件更新（updateWhere）', async () => {
  const driver = makeDriver();
  const tx = makeStore(driver, { transactional: true });
  await expect(
    tx.updateWhere('invitations', { status: 'unused' }, { status: 'used' })
  ).rejects.toThrow(/doc operations only/);
});

test('runTransaction 注入的 store 自动带事务约束', async () => {
  const driver = makeDriver();
  driver.runTransaction = async (fn) => fn(driver);
  const store = makeStore(driver);
  await expect(store.runTransaction(async (tx) => tx.find('tasks', {}))).rejects.toThrow(
    /doc operations only/
  );
});

test('setDoc 通过 doc().set 创建确定性文档并补 createdAt', async () => {
  const driver = makeDriver();
  const store = makeStore(driver);
  const doc = await store.setDoc('configs', 'firstAdminInitialized', {
    key: 'firstAdminInitialized',
    value: { memberId: 'm1' }
  });
  expect(doc._id).toBe('firstAdminInitialized');
  expect(doc.createdAt).toBeInstanceOf(Date);
  expect(driver.ops.some((o) => o[0] === 'set' && o[2] === 'firstAdminInitialized')).toBe(true);
  const saved = driver.docs.get('configs').get('firstAdminInitialized');
  expect(saved.key).toBe('firstAdminInitialized');
});

test('R14：find 自动分页拉全，跨默认 100 条批次边界', async () => {
  const driver = makeDriver(250);
  const store = makeStore(driver);
  const rows = await store.find('items', {});
  expect(rows.length).toBe(250);
  const pages = driver.ops.filter((o) => o[0] === 'where-get');
  expect(pages.length).toBe(3);
  expect(pages[0][2]).toBe(0);
  expect(pages[1][2]).toBe(100);
  expect(pages[2][2]).toBe(200);
});

test('setDoc 更新已有确定性文档时保留原 createdAt', async () => {
  const driver = makeDriver();
  const store = makeStore(driver);
  const first = await store.setDoc('notifications', 'n1', { eventId: 'e1', recipientId: 'r1' });
  const second = await store.setDoc('notifications', 'n1', { eventId: 'e1', recipientId: 'r1' });
  expect(second.createdAt.getTime()).toBe(first.createdAt.getTime());
});
