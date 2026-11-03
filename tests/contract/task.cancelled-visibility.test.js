/** F7：活动取消后，未认领的开放任务从干事列表隐藏；已认领的人仍可见并标「活动已取消」。内存事务，不连线上。 */
const fs = require('fs');
const path = require('path');
const { seed, call } = require('../helpers/role-workflow');

const base = {
  activityId: 'act',
  category: 'photo',
  deliverables: ['photo'],
  mode: 'open_claim',
  quota: 2,
  status: 'pending_arrange',
  publishStatus: 'published',
  activeParticipantMemberIds: [],
  allTimeParticipantMemberIds: []
};

function fresh() {
  return seed({
    tasks: [
      { ...base, _id: 'claimed', name: '已认领任务' },
      { ...base, _id: 'unclaimed', name: '未认领任务' }
    ]
  });
}

const ids = async (s, actor) => (await call(s, actor, 'task.list')).tasks.map((t) => t._id).sort();

test('取消前：干事都能看到两条开放任务，均未标取消', async () => {
  const s = fresh();
  await call(s, 'staff', 'claim.claimTask', { taskId: 'claimed' });
  expect(await ids(s, 'staff2')).toEqual(['claimed', 'unclaimed']);
  const list = (await call(s, 'staff', 'task.list')).tasks;
  expect(list.every((t) => t.activityCancelled === false)).toBe(true);
});

test('取消后：未认领的干事看不到该活动的开放任务（含之后新入职干事）', async () => {
  const s = fresh();
  await call(s, 'staff', 'claim.claimTask', { taskId: 'claimed' });
  await call(s, 'office', 'activity.cancelActivity', { activityId: 'act', reason: '测试结束' });
  expect(await ids(s, 'staff2')).toEqual([]);
  // 新入职干事
  await s.setDoc('members', 'newbie', {
    _id: 'newbie',
    name: 'newbie',
    department: 'image',
    roles: ['image_staff'],
    status: 'active'
  });
  await s.setDoc('wechatBindings', 'b-newbie', {
    _id: 'b-newbie',
    openid: 'wx-newbie',
    memberId: 'newbie',
    status: 'active'
  });
  expect(await ids(s, 'newbie')).toEqual([]);
});

test('取消后：已认领的干事仍能看到自己的任务，并标「活动已取消」，不能再认领其他', async () => {
  const s = fresh();
  await call(s, 'staff', 'claim.claimTask', { taskId: 'claimed' });
  await call(s, 'office', 'activity.cancelActivity', { activityId: 'act', reason: '测试结束' });
  const list = (await call(s, 'staff', 'task.list')).tasks;
  expect(list.map((t) => t._id)).toEqual(['claimed']);
  expect(list[0]).toMatchObject({ activityCancelled: true, viewer: { canClaim: false } });
});

test('负责人视图不受影响：仍看全部任务，并标「活动已取消」', async () => {
  const s = fresh();
  await call(s, 'office', 'activity.cancelActivity', { activityId: 'act', reason: '测试结束' });
  const list = (await call(s, 'director', 'task.list')).tasks;
  expect(list.map((t) => t._id).sort()).toEqual(['claimed', 'unclaimed']);
  expect(list.every((t) => t.activityCancelled === true)).toBe(true);
});

test('任务列表模板显示「活动已取消」标记', () => {
  const wxml = fs.readFileSync(
    path.resolve(__dirname, '../../miniprogram/pages/tasks/tasks.wxml'),
    'utf8'
  );
  expect(wxml).toMatch(/wx:if="\{\{item\.activityCancelled\}\}"[^>]*>活动已取消</);
});
