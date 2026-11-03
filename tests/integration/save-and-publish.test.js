/** CR-004 T008：实际任务页“保存并发布”草稿确认（CR004-FR-010，AC15/AC16）；内存事务，不连线上。 */
const { seed, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');
let store, app, calls, modals, answer, storage;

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
  storage = {};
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
    getStorageSync: jest.fn((k) => (k in storage ? storage[k] : '')),
    setStorageSync: jest.fn((k, v) => {
      storage[k] = JSON.parse(JSON.stringify(v));
    }),
    removeStorageSync: jest.fn((k) => {
      delete storage[k];
    }),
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

test('发布失败时新任务保留为草稿，表单保留以便直接重试（F4）', async () => {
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
  expect(page.data.name).toBe('新任务C');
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

describe('F4：保存并发布重试复用上一次留下的草稿', () => {
  test('页面过期：他人已先发布，首次失败留草稿；重试走范围新增复用该草稿，不再新建', async () => {
    store = seed({ tasks: [] });
    const page = await openPage();
    // 页面加载后，另一负责人先创建并首次发布了活动（本页数据已过期）。
    await runAction(groups.task, store, 'wx-director', 'task.createTask', {
      activityId: 'act',
      name: 'E的任务',
      category: 'photo',
      deliverables: ['photo'],
      mode: 'open_claim',
      quota: 1
    }).then(({ taskId }) =>
      runAction(groups.task, store, 'wx-director', 'task.publishFirstFullSet', {
        activityId: 'act',
        taskIds: [taskId]
      })
    );
    await page.onSaveAndPublish();
    let mine = await store.find('tasks', { name: '新任务C' });
    expect(mine.map((t) => t.publishStatus)).toEqual(['draft']);
    expect(page.data.name).toBe('新任务C');

    calls.length = 0;
    await page.onSaveAndPublish();
    mine = await store.find('tasks', { name: '新任务C' });
    expect(mine).toHaveLength(1);
    expect(mine[0].publishStatus).toBe('published');
    expect(writes()).toEqual(['task.changeScope']);
    expect(page.data.name).toBe('');
  });

  test('首次发布未完成时重试：确认名单不重复列出该草稿，发布后仍只有一份', async () => {
    const page = await openPage();
    let failOnce = true;
    global.wx.showModal = jest.fn((options) => {
      modals.push(options);
      const go = () => options.success({ confirm: true });
      if (failOnce) {
        failOnce = false;
        // 确认后草稿 B 被他人删除出名单（模拟发布前数据变化），本次发布失败。
        store.update('tasks', 'B', { publishStatus: 'removed_from_scope' }).then(go);
      } else go();
    });
    await page.onSaveAndPublish();
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);

    calls.length = 0;
    await page.onSaveAndPublish();
    const mine = await store.find('tasks', { name: '新任务C' });
    expect(mine).toHaveLength(1);
    expect(mine[0].publishStatus).toBe('published');
    expect(calls).not.toContain('task.createTask');
    const content = modals[modals.length - 1].content;
    expect(content.split('新任务C').length - 1).toBe(1);
    expect((await store.get('tasks', 'A')).publishStatus).toBe('published');
  });

  test('失败后改了表单内容再提交：按新任务创建（不把旧草稿当成新内容发布）', async () => {
    store = seed({ tasks: [] });
    const page = await openPage();
    await store.update('activities', 'act', { firstPublishedAt: new Date() });
    // 页面仍认为未首次发布 → publishFirstFullSet 失败，留下草稿
    await page.onSaveAndPublish();
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);
    page.setData({ name: '新任务D' });
    await page.onSaveAndPublish();
    expect((await store.find('tasks', { name: '新任务D' }))[0].publishStatus).toBe('published');
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);
  });
});

describe('F4 续：发布失败后的「仅保存草稿」与确认名单标注（PM 11-03）', () => {
  async function failOnceLeavingDraft() {
    store = seed({ tasks: [] });
    const page = await openPage();
    await store.update('activities', 'act', { firstPublishedAt: new Date() });
    // 页面仍认为未首次发布 → publishFirstFullSet 失败，留下草稿「新任务C」
    await page.onSaveAndPublish();
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);
    return page;
  }

  test('(b) 发布失败后点「仅保存草稿」：复用同一份草稿，不再新建', async () => {
    const page = await failOnceLeavingDraft();
    calls.length = 0;
    global.wx.showToast.mockClear();
    await page.onSave();
    const mine = await store.find('tasks', { name: '新任务C' });
    expect(mine).toHaveLength(1);
    expect(mine[0].publishStatus).toBe('draft');
    expect(calls).not.toContain('task.createTask');
    expect(writes()).toEqual([]);
    expect(global.wx.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '已保存任务草稿' })
    );
    expect(page.data.name).toBe('');
    // 复用记录随表单清空：再填同样内容视为新的一次保存
    expect(page.retryDraft).toBeNull();
  });

  test('(c) 重试时确认名单把复用的草稿标为「草稿」，不标「本次新建」', async () => {
    const page = await openPage();
    let failOnce = true;
    global.wx.showModal = jest.fn((options) => {
      modals.push(options);
      const go = () => options.success({ confirm: true });
      if (failOnce) {
        failOnce = false;
        store.update('tasks', 'B', { publishStatus: 'removed_from_scope' }).then(go);
      } else go();
    });
    await page.onSaveAndPublish();
    expect(modals[0].content).toContain('新任务C（本次新建）');
    await page.onSaveAndPublish();
    const content = modals[modals.length - 1].content;
    expect(content).toContain('新任务C（草稿）');
    expect(content).not.toContain('本次新建');
  });
});

describe('F4 第三轮：改表单后再发布、离开页面后重试（PM 11-03）', () => {
  // 首次发布未完成：确认弹窗后草稿 A 被他人发布 → publishFirstFullSet 整体失败，留下草稿「新任务C」。
  async function failFirstPublish() {
    store = seed({ tasks: [draft('A', '草稿A')] });
    const page = await openPage();
    let failOnce = true;
    global.wx.showModal = jest.fn((options) => {
      modals.push(options);
      const go = () => options.success({ confirm: answer, cancel: !answer });
      if (failOnce) {
        failOnce = false;
        store.update('tasks', 'A', { publishStatus: 'published' }).then(go);
      } else go();
    });
    await page.onSaveAndPublish();
    const c = await store.find('tasks', { name: '新任务C' });
    expect(c.map((t) => t.publishStatus)).toEqual(['draft']);
    expect((await store.get('activities', 'act')).firstPublishedAt).toBeFalsy();
    modals.length = 0;
    calls.length = 0;
    return page;
  }

  test('改了表单再发布：先提示，确认后只发布新内容，旧草稿不随本次发布', async () => {
    const page = await failFirstPublish();
    page.setData({ name: '新任务D' });
    await page.onSaveAndPublish();
    expect(modals[0].title).toBe('表单已改动');
    expect(modals[0].content).toContain('「新任务C」不随本次发布，保留为草稿');
    // 旧草稿不出现在一并发布的确认名单里
    expect(modals.slice(1).every((m) => m.content.indexOf('新任务C') < 0)).toBe(true);
    expect((await store.find('tasks', { name: '新任务D' }))[0].publishStatus).toBe('published');
    expect((await store.find('tasks', { name: '新任务C' }))[0].publishStatus).toBe('draft');
    const published = await store.find('notifications', { type: 'task_published' });
    expect(JSON.stringify(published)).not.toContain('新任务C');
  });

  test('改了表单再发布：在提示里取消则不写入，表单保留', async () => {
    const page = await failFirstPublish();
    page.setData({ name: '新任务D' });
    answer = false;
    await page.onSaveAndPublish();
    expect(modals).toHaveLength(1);
    expect(writes()).toEqual([]);
    expect(page.data.name).toBe('新任务D');
    expect(await store.find('tasks', { name: '新任务D' })).toEqual([]);
    expect((await store.find('tasks', { name: '新任务C' }))[0].publishStatus).toBe('draft');
  });

  test('离开页面后回来（页面重建）重试：从本地记忆复用同一份草稿，不再新建', async () => {
    await failFirstPublish();
    expect(storage['tasks.retryDraft']).toMatchObject({ memberId: 'director' });
    // 页面被销毁后重新打开，表单重新填写同样内容
    const page = await openPage();
    expect(page.data.name).toBe('新任务C');
    calls.length = 0;
    await page.onSaveAndPublish();
    const mine = await store.find('tasks', { name: '新任务C' });
    expect(mine).toHaveLength(1);
    expect(mine[0].publishStatus).toBe('published');
    expect(calls).not.toContain('task.createTask');
    // 成功后清除记忆
    expect(storage['tasks.retryDraft']).toBeUndefined();
  });

  test('离开页面后回来点「仅保存草稿」：同样复用，不新建', async () => {
    await failFirstPublish();
    const page = await openPage();
    calls.length = 0;
    await page.onSave();
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(1);
    expect(calls).not.toContain('task.createTask');
  });

  test('重试记忆按成员隔离：其他成员的记忆不被复用', async () => {
    await failFirstPublish();
    storage['tasks.retryDraft'].memberId = 'someone-else';
    const page = await openPage();
    calls.length = 0;
    await page.onSave();
    expect(calls).toContain('task.createTask');
    expect(await store.find('tasks', { name: '新任务C' })).toHaveLength(2);
  });
});
