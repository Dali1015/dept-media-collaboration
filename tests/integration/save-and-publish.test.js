/** CR-004 T008：实际任务页“保存并发布”草稿确认（CR004-FR-010，AC15/AC16）；内存事务，不连线上。 */
const { seed, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
let store, app, calls, modals, answer;

const draft = (id, name) => ({
  _id: id,
  activityId: 'act',
  name,
  category: 'photo',
  deliverables: ['photo'],
  mode: 'open_claim',
  quota: 1,
  status: 'pending_arrange',
  publishStatus: 'draft',
  activeParticipantMemberIds: [],
  allTimeParticipantMemberIds: []
});

beforeEach(() => {
  store = seed({ tasks: [draft('A', '草稿A'), draft('B', '草稿B')] });
  app = { globalData: {} };
  calls = [];
  modals = [];
  answer = true;
  global.getApp = () => app;
  global.wx = {
    cloud: {
      callFunction: async ({ name, data }) => {
        calls.push(data.action);
        try {
          return {
            result: {
              ok: true,
              data: await runAction(groups[name], store, 'wx-director', data.action, data)
            }
          };
        } catch (error) {
          return { result: { ok: false, error: { code: error.code || 'GEN_INTERNAL' } } };
        }
      }
    },
    showToast: jest.fn(),
    switchTab: jest.fn(),
    navigateTo: jest.fn(),
    reLaunch: jest.fn(),
    stopPullDownRefresh: jest.fn(),
    showModal: jest.fn((options) => {
      modals.push(options);
      options.success({ confirm: answer, cancel: !answer });
    })
  };
});

async function openPage() {
  let page;
  global.Page = (definition) => {
    page = definition;
  };
  jest.isolateModules(() => require('../../miniprogram/pages/tasks/tasks.js'));
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = (patch) => Object.assign(page.data, patch);
  page.route = 'pages/tasks/tasks';
  page.getTabBar = () => ({ sync: jest.fn() });
  if (page.onLoad) page.onLoad({});
  await page.onShow();
  page.onPickActivity({ detail: { value: 0 } });
  page.setData({ name: '新任务C', deliverables: 'photo', quota: '1', modeIndex: 1 });
  return page;
}

const writes = () => calls.filter((a) => a !== 'auth.profile' && !/\.list/.test(a));

test('AC15：有其他草稿时先确认并列出 A、B、C，确认后三者一并发布', async () => {
  const page = await openPage();
  await page.onSaveAndPublish();
  expect(modals).toHaveLength(1);
  expect(modals[0].content).toContain('草稿A');
  expect(modals[0].content).toContain('草稿B');
  expect(modals[0].content).toContain('新任务C（本次新建）');
  const tasks = await store.find('tasks', { activityId: 'act' });
  expect(tasks.map((t) => [t.name, t.publishStatus]).sort()).toEqual([
    ['新任务C', 'published'],
    ['草稿A', 'published'],
    ['草稿B', 'published']
  ]);
  expect(page.data.name).toBe('');
});

test('AC15：取消后不创建、不发布，表单保留', async () => {
  answer = false;
  const page = await openPage();
  const before = calls.length;
  await page.onSaveAndPublish();
  expect(modals).toHaveLength(1);
  expect(calls.slice(before)).toEqual([]);
  expect(await store.find('tasks', { name: '新任务C' })).toEqual([]);
  expect((await store.get('tasks', 'A')).publishStatus).toBe('draft');
  expect(page.data.name).toBe('新任务C');
  expect(page.data.saving).toBe(false);
});

test('AC16：无其他草稿时不弹确认，直接创建并发布', async () => {
  store = seed({ tasks: [] });
  const page = await openPage();
  await page.onSaveAndPublish();
  expect(modals).toHaveLength(0);
  const tasks = await store.find('tasks', { name: '新任务C' });
  expect(tasks[0].publishStatus).toBe('published');
});

test('AC16：活动已首次发布时不弹确认，新任务走范围新增', async () => {
  await store.update('activities', 'act', { firstPublishedAt: new Date('2026-11-01T00:00:00Z') });
  const page = await openPage();
  await page.onSaveAndPublish();
  expect(modals).toHaveLength(0);
  expect(writes()).toEqual(['task.createTask', 'task.changeScope']);
  expect((await store.get('tasks', 'A')).publishStatus).toBe('draft');
});

test('发布失败时新任务保留为草稿，表单清空避免重复创建', async () => {
  const page = await openPage();
  // 确认后另一负责人先删掉/改动了草稿 B（模拟：B 已被发布），整体发布失败。
  global.wx.showModal = jest.fn((options) => {
    store
      .update('tasks', 'B', { publishStatus: 'published' })
      .then(() => options.success({ confirm: true }));
  });
  await page.onSaveAndPublish();
  const c = await store.find('tasks', { name: '新任务C' });
  expect(c).toHaveLength(1);
  expect(c[0].publishStatus).toBe('draft');
  expect((await store.get('tasks', 'A')).publishStatus).toBe('draft');
  expect(page.data.name).toBe('');
  expect(wx.showToast).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: expect.stringContaining('任务已存为草稿') })
  );
  expect(await store.find('notifications', { type: 'task_published' })).toEqual([]);
});

test('连点：保存进行中再次点击不重复创建', async () => {
  const page = await openPage();
  const first = page.onSaveAndPublish();
  const second = page.onSaveAndPublish();
  await Promise.all([first, second]);
  expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);
});
