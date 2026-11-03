/**
 * F12：activity.list、task.list 按创建时间倒序（最新在前）；
 * member.listMembers 按角色排（owner > 系统管理员 > 行政部成员 > 影像部负责人 > 影像部干事），同角色内按加入时间从早到晚（PM 11-03）。
 */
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

test('member.listMembers：按角色排，同一角色内先加入的在前', async () => {
  const { s } = withTimes();
  // 加入时间故意与角色顺序相反：干事最早、owner 最晚。
  const joined = {
    target2: '2026-09-01',
    staff2: '2026-09-02',
    target: '2026-09-03',
    staff: '2026-09-04',
    director: '2026-09-05',
    office: '2026-09-06',
    otherAdmin: '2026-09-07',
    owner: '2026-09-08'
  };
  for (const id of Object.keys(joined)) await stamp(s, 'members', id, joined[id] + 'T00:00:00Z');
  // 负责人+干事双角色按负责人计；无角色排最后。
  await s.setDoc('members', 'combo', {
    _id: 'combo',
    name: 'combo',
    department: 'image',
    roles: ['image_staff', 'image_director'],
    status: 'active',
    createdAt: at('2026-08-01T00:00:00Z')
  });
  await s.setDoc('members', 'norole', {
    _id: 'norole',
    name: 'norole',
    department: 'image',
    roles: [],
    status: 'active',
    createdAt: at('2026-07-01T00:00:00Z')
  });
  const ids = (await call(s, 'owner', 'member.listMembers')).members.map((m) => m._id);
  expect(ids).toEqual([
    'owner',
    'otherAdmin',
    'office',
    'combo',
    'director',
    'target2',
    'staff2',
    'target',
    'staff',
    'norole'
  ]);
});
