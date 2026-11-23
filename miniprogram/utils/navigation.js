const TABS = [
  {
    pagePath: 'pages/activities/activities',
    text: '活动',
    capability: 'viewActivities',
    icon: 'activities'
  },
  { pagePath: 'pages/tasks/tasks', text: '任务', capability: 'viewTasks', icon: 'tasks' },
  {
    pagePath: 'pages/notifications/notifications',
    text: '通知',
    capability: 'viewNotifications',
    icon: 'notifications'
  },
  {
    pagePath: 'pages/statistics/statistics',
    text: '统计',
    capability: 'viewStats',
    icon: 'statistics'
  },
  { pagePath: 'pages/admin/admin', text: '成员', capability: 'manageMembers', icon: 'members' }
];

function tabsFor(profile) {
  const caps = (profile && profile.capabilities) || {};
  return TABS.filter((tab) => caps[tab.capability]).map((tab) => ({ ...tab }));
}

function homePath(profile) {
  const caps = (profile && profile.capabilities) || {};
  if (caps.viewActivities) return '/pages/activities/activities';
  if (caps.viewTasks) return '/pages/tasks/tasks';
  if (caps.manageMembers) return '/pages/admin/admin';
  const first = tabsFor(profile)[0];
  return first ? '/' + first.pagePath : '';
}

module.exports = { tabsFor, homePath };
