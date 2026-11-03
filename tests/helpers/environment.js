/**
 * 006 离线测试共用的合成环境登记（虚构 ID，不对应任何真实云环境）。
 */
function registry() {
  return {
    schemaVersion: 1,
    profiles: {
      development: { cloudEnvId: '' },
      test: {
        cloudEnvId: 'env-fake-test-a1',
        appId: 'wx-fake-app-test',
        region: 'ap-fake-1',
        storageResourceIds: ['bucket-fake-test-a1'],
        ownershipEvidence: 'evidence/fake-test-console-record',
        verificationState: 'verified',
        allowedChannels: ['develop', 'trial'],
        credentialReference: 'ref:fake-test-deployer'
      },
      production: {
        cloudEnvId: 'env-fake-prod-b2',
        appId: 'wx-fake-app-prod',
        region: 'ap-fake-1',
        storageResourceIds: ['bucket-fake-prod-b2'],
        ownershipEvidence: 'evidence/fake-prod-console-record',
        verificationState: 'verified',
        allowedChannels: ['release', 'trial', 'develop'],
        credentialReference: 'ref:fake-prod-deployer'
      }
    }
  };
}

module.exports = { registry };
