/** F12：原先未排序的列表（activity.list、task.list、member.listMembers）统一按创建时间倒序。 */
const { seed, call } = require('../helpers/role-workflow');

const at = (iso) => new Date(iso);

function withTimes() {
  return { s: seed() };
}

async function stamp(s, name, id, iso) {
  const doc = await s.get(name, id);
  await s.setDoc(name, id, Object.assign({}, doc, { createdAt: at(iso) }));
}

test('activity.list：最新创建的在前', async () => {
  const { s } = withTimes();
  await stamp(s, 'activities', 'act', '2026-10-02T00:00:00Z');
  const base = await s.get('activities', 'act');
  const copy = (id, iso) =>
    s.setDoc('activities', id, Object.assign({}, base, { _id: id, createdAt: at(iso) }));
  await copy('old', '2026-09-01T00:00:00Z');
  await copy('new', '2026-10-20T00:00:00Z');
  for (const actor of ['office', 'director']) {
    const ids = (await call(s, actor, 'activity.list')).activities.map((a) => a._id);
    expect(ids).toEqual(['new', 'act', 'old']);
  }
});

test('task.list：最新创建的在前', async () => {
  const { s } = withTimes();
  await stamp(s, 'tasks', 'open', '2026-10-03T00:00:00Z');
  await stamp(s, 'tasks', 'assigned', '2026-10-05T00:00:00Z');
  const ids = (await call(s, 'director', 'task.list')).tasks.map((t) => t._id);
  expect(ids).toEqual(['assigned', 'open']);
});

test('member.listMembers：最新加入的在前', async () => {
  const { s } = withTimes();
  const all = await s.find('members', {});
  let day = 1;
  for (const m of all) {
    await stamp(s, 'members', m._id, `2026-09-${String(day++).padStart(2, '0')}T00:00:00Z`);
  }
  const ids = (await call(s, 'owner', 'member.listMembers')).members.map((m) => m._id);
  expect(ids).toEqual(all.map((m) => m._id).reverse());
});
