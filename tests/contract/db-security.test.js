const {
  listCollections,
  buildSecurityRules
} = require('../../cloudfunctions/_shared/initCollections');

describe('云数据库安全规则（S1、NFR-001、宪章 IV）', () => {
  test('覆盖 data-model.md 全部 13 个集合', () => {
    const cols = listCollections();
    expect(cols).toEqual(
      expect.arrayContaining([
        'members',
        'invitations',
        'wechatBindings',
        'activities',
        'activityDecisions',
        'tasks',
        'taskParticipants',
        'exitRequests',
        'submissions',
        'teacherReviews',
        'auditLogs',
        'notifications',
        'configs'
      ])
    );
    expect(cols).toHaveLength(13);
  });

  test('每个集合客户端读写均拒绝（仅云函数可读写）', () => {
    const rules = buildSecurityRules();
    for (const c of listCollections()) {
      expect(rules[c]).toEqual({ read: false, write: false });
    }
  });
});