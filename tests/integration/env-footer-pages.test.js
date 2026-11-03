/**
 * 环境标识页脚接入底部栏页面（PM 11-03 第四轮）：活动、任务、通知、统计、成员五个页面
 * 在 json 中引入 env-footer，并放在主内容 .page 的最下方。只读源码，不运行云端。
 */
const fs = require('fs');
const path = require('path');

const mini = path.resolve(__dirname, '../../miniprogram');
const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json'), 'utf8'));
const TAB_PAGES = app.tabBar.list.map((item) => item.pagePath);

test('底部栏恰为活动、任务、通知、统计、成员五个页面', () => {
  expect(TAB_PAGES.slice().sort()).toEqual(
    [
      'pages/activities/activities',
      'pages/admin/admin',
      'pages/notifications/notifications',
      'pages/statistics/statistics',
      'pages/tasks/tasks'
    ].sort()
  );
});

test.each(TAB_PAGES)('%s 引入 env-footer 组件', (route) => {
  const json = JSON.parse(fs.readFileSync(path.join(mini, route + '.json'), 'utf8'));
  expect(json.usingComponents).toEqual({ 'env-footer': '/components/env-footer/index' });
  expect(fs.existsSync(path.join(mini, 'components/env-footer/index.js'))).toBe(true);
});

test.each(TAB_PAGES)('%s 的 env-footer 位于主内容 .page 最下方且只出现一次', (route) => {
  const lines = fs.readFileSync(path.join(mini, route + '.wxml'), 'utf8').split('\n');
  expect(lines.filter((line) => line.includes('<env-footer')).length).toBe(1);
  expect(lines[0]).toBe('<block wx:if="{{sessionReady && accessAllowed}}">');
  expect(lines[1]).toBe('  <view class="page">');
  const end = lines.indexOf('</block>');
  expect(lines[end - 1]).toBe('  </view>');
  expect(lines[end - 2]).toBe('    <env-footer />');
});
