/** CR-004 T009：“保存并发布”草稿确认名单（CR004-FR-010，AC15/AC16）。 */
const { planSaveAndPublish, MAX_NAMES } = require('../../miniprogram/utils/publish-confirm');

const act = { _id: 'act', firstPublishedAt: null };
const draft = (id, name, extra) =>
  Object.assign({ _id: id, name, activityId: 'act', publishStatus: 'draft' }, extra || {});

test('AC15：未首次发布且有其他草稿时需确认，列出全部草稿与新任务', () => {
  const plan = planSaveAndPublish(act, [draft('a', 'A'), draft('b', 'B')], 'C');
  expect(plan.needConfirm).toBe(true);
  expect(plan.draftIds).toEqual(['a', 'b']);
  expect(plan.names).toEqual(['A', 'B', 'C（本次新建）']);
  expect(plan.total).toBe(3);
  expect(plan.content).toContain('1. A\n2. B\n3. C（本次新建）');
});

test('只计入本活动的草稿：其他活动、已发布、已移出的任务不列入', () => {
  const plan = planSaveAndPublish(
    act,
    [
      draft('a', 'A'),
      draft('x', '别的活动', { activityId: 'other' }),
      draft('p', '已发布', { publishStatus: 'published' }),
      draft('r', '已移出', { publishStatus: 'removed_from_scope' })
    ],
    'C'
  );
  expect(plan.draftIds).toEqual(['a']);
  expect(plan.names).toEqual(['A', 'C（本次新建）']);
});

test('AC16：无其他草稿时不需确认', () => {
  const plan = planSaveAndPublish(act, [draft('x', 'X', { activityId: 'other' })], 'C');
  expect(plan.needConfirm).toBe(false);
  expect(plan.draftIds).toEqual([]);
});

test('AC16：活动已首次发布时不需确认（走范围新增）', () => {
  const plan = planSaveAndPublish(
    { _id: 'act', firstPublishedAt: '2026-11-01T00:00:00Z' },
    [draft('a', 'A')],
    'C'
  );
  expect(plan.needConfirm).toBe(false);
});

test('名单过长时截断已有草稿、注明总数，本次新任务始终可见', () => {
  const many = Array.from({ length: 12 }, (_, i) => draft('d' + i, '草稿' + i));
  const plan = planSaveAndPublish(act, many, '新任务');
  expect(plan.total).toBe(13);
  expect(plan.draftIds).toHaveLength(12);
  const lines = plan.content.split('\n');
  expect(lines[0]).toContain('全部 13 项');
  expect(lines.filter((l) => /^\d+\. /.test(l))).toHaveLength(MAX_NAMES);
  expect(plan.content).toContain('…另有 5 项草稿');
  expect(plan.content).toContain('13. 新任务（本次新建）');
  expect(plan.content).not.toContain('草稿7');
});

test('恰好等于上限时不截断', () => {
  const list = Array.from({ length: MAX_NAMES - 1 }, (_, i) => draft('d' + i, '草稿' + i));
  const plan = planSaveAndPublish(act, list, '新任务');
  expect(plan.content).not.toContain('另有');
  expect(plan.content).toContain(MAX_NAMES + '. 新任务（本次新建）');
});

test('草稿缺名称时以占位名显示，不抛错', () => {
  const plan = planSaveAndPublish(act, [draft('a', '')], 'C');
  expect(plan.names[0]).toBe('未命名任务');
});

test('F4：重试复用的草稿标为「草稿」，不标「本次新建」，且不计入 draftIds', () => {
  const act = { _id: 'act' };
  const tasks = [{ _id: 'a', activityId: 'act', name: 'A', publishStatus: 'draft' }];
  const plan = planSaveAndPublish(act, tasks, 'C', undefined, { reusedDraft: true });
  expect(plan.names).toEqual(['A', 'C（草稿）']);
  expect(plan.draftIds).toEqual(['a']);
  expect(plan.content).not.toContain('本次新建');
});
