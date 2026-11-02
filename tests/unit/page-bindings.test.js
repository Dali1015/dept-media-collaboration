const fs = require('fs');
const path = require('path');
const mini = path.resolve(__dirname, '../../miniprogram');
const app = JSON.parse(fs.readFileSync(path.join(mini, 'app.json'), 'utf8'));

test.each(app.pages)('页面事件绑定可用：%s', (route) => {
  let page;
  global.Page = (definition) => {
    page = definition;
  };
  jest.isolateModules(() => {
    require(path.join(mini, route + '.js'));
  });
  const source = fs.readFileSync(path.join(mini, route + '.wxml'), 'utf8');
  const handlers = [...source.matchAll(/\b(?:bind|catch)[\w:]*="([\w]+)"/g)].map(
    (match) => match[1]
  );
  for (const handler of handlers) expect(typeof page[handler]).toBe('function');
});

test('身份导航的五个页面均注册为原生 tab，且开启自定义导航', () => {
  const { tabsFor } = require('../../miniprogram/utils/navigation');
  const { capabilitiesFor } = require('../../cloudfunctions/_shared/profile');
  const tabs = tabsFor({
    capabilities: capabilitiesFor(['admin', 'admin_department', 'image_director', 'image_staff'])
  });
  expect(app.tabBar.custom).toBe(true);
  for (const tab of tabs)
    expect(app.tabBar.list.some((item) => item.pagePath === tab.pagePath)).toBe(true);
});
