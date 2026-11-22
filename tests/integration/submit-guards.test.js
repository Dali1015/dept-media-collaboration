/** F5：「创建活动」「保存并发布」「仅保存草稿」提交中禁用并显示加载，处理函数进行中直接返回。内存事务，不连线上。 */
const fs = require('fs');
const path = require('path');
const { seed, groups } = require('../helpers/role-workflow');
const { runAction } = require('../../cloudfunctions/_shared/dispatch');

const MINI = path.resolve(__dirname, '../../miniprogram');
let store, actor;

beforeEach(() => {
  store = seed({ tasks: [] });
  global.getApp = () => ({ globalData: {} });
  global.wx = {
    cloud: {
      callFunction: async ({ name, data }) => {
        try {
          return {
            result: {
              ok: true,
              data: await runAction(groups[name], store, 'wx-' + actor, data.action, data)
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
    showModal: jest.fn((o) => o.success({ confirm: true, cancel: false }))
  };
});

async function open(route) {
  let page;
  global.Page = (definition) => {
    page = definition;
  };
  jest.isolateModules(() => require(path.join(MINI, route + '.js')));
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = (patch) => Object.assign(page.data, patch);
  page.route = route;
  page.getTabBar = () => ({ sync: jest.fn() });
  if (page.onLoad) page.onLoad({});
  await page.onShow();
  return page;
}

function button(route, handler) {
  const wxml = fs.readFileSync(path.join(MINI, route + '.wxml'), 'utf8');
  const at = wxml.indexOf('bindtap="' + handler + '"');
  expect(at).toBeGreaterThan(-1);
  return wxml.slice(wxml.lastIndexOf('<button', at), wxml.indexOf('>', at));
}

test.each([
  ['pages/activities/activities', 'onSave'],
  ['pages/tasks/tasks', 'onSaveAndPublish'],
  ['pages/tasks/tasks', 'onSave']
])('%s %s：按钮提交中 disabled 且 loading', (route, handler) => {
  const tag = button(route, handler);
  expect(tag).toMatch(/loading="\{\{saving\}\}"/);
  expect(tag).toMatch(/disabled="\{\{[^}]*\bsaving\b[^}]*\}\}"/);
});

test('「创建活动」连点只创建一条活动', async () => {
  actor = 'office';
  const page = await open('pages/activities/activities');
  page.setData({
    name: '连点活动',
    form: '现场',
    time: '11-08 14:00',
    place: '礼堂',
    host: '主办方',
    mediaRequirement: '摄影'
  });
  await Promise.all([page.onSave(), page.onSave(), page.onSave()]);
  expect(await store.find('activities', { name: '连点活动' })).toHaveLength(1);
  expect(page.data.saving).toBe(false);
});

test('「仅保存草稿」连点只创建一份草稿', async () => {
  actor = 'director';
  const page = await open('pages/tasks/tasks');
  page.onPickActivity({ detail: { value: 0 } });
  page.setData({ name: '连点草稿', deliverables: 'photo', quota: '1', modeIndex: 1 });
  await Promise.all([page.onSave(), page.onSave()]);
  expect(await store.find('tasks', { name: '连点草稿' })).toHaveLength(1);
});

test('「保存并发布」与「仅保存草稿」交替连点只创建一份', async () => {
  actor = 'director';
  const page = await open('pages/tasks/tasks');
  page.onPickActivity({ detail: { value: 0 } });
  page.setData({ name: '交替连点', deliverables: 'photo', quota: '1', modeIndex: 1 });
  await Promise.all([page.onSaveAndPublish(), page.onSave()]);
  expect(await store.find('tasks', { name: '交替连点' })).toHaveLength(1);
});

test('008：任务提交中关闭或重新打开抽屉不丢失表单与重试状态', async () => {
  actor = 'director';
  const page = await open('pages/tasks/tasks');
  page.onPickActivity({ detail: { value: 0 } });
  page.onOpenTaskForm();
  page.setData({ name: '抽屉中的任务', quota: '1' });
  const submit = page.onSave();
  expect(page.data.saving).toBe(true);
  page.setRetryDraft({ key: 'retry-key', taskId: 'existing-draft' });
  page.onCloseTaskForm();
  page.onOpenTaskForm();
  expect(page.data.taskFormOpen).toBe(true);
  expect(page.data.name).toBe('抽屉中的任务');
  expect(page.currentRetry()).toEqual({ key: 'retry-key', taskId: 'existing-draft' });
  await submit;
  expect(await store.find('tasks', { name: '抽屉中的任务' })).toHaveLength(1);
  expect(page.data.taskFormOpen).toBe(false);
});

test('008：成员建档进行中不能关闭抽屉或重复提交', async () => {
  actor = 'owner';
  const page = await open('pages/admin/admin');
  page.setData({ showCreate: true, name: '抽屉成员', department: 'image', roles: ['image_staff'] });
  const submit = page.onCreate();
  expect(page.data.creating).toBe(true);
  page.onToggleCreate();
  expect(page.data.showCreate).toBe(true);
  await Promise.all([submit, page.onCreate()]);
  expect(await store.find('members', { name: '抽屉成员' })).toHaveLength(1);
});
