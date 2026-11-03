module.exports = {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/tests/jest.globalSetup.js',
  setupFiles: ['<rootDir>/tests/jest.setupOffline.js'],
  roots: ['<rootDir>/tests'],
  testMatch: [
    '**/tests/unit/**/*.test.js',
    '**/tests/contract/**/*.test.js',
    '**/tests/integration/**/*.test.js',
    '**/tests/environment/**/*.test.js'
  ],
  clearMocks: true,
  collectCoverage: false,
  coveragePathIgnorePatterns: ['/node_modules/', '/shared/', '/_shared/'],
  modulePathIgnorePatterns: ['<rootDir>/cloudfunctions/.*/node_modules'],
  maxWorkers: 1
};
