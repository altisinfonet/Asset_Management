// The app's JavaScript against a live API (src/integration): plain Node with its real `fetch`
// (the jest-expo preset replaces `fetch` with a mock, which is right for unit tests but not here).
// Same Babel transform and native-module mocks as the unit tests.
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/src/integration/**/*.test.ts'],
  setupFiles: ['<rootDir>/jest.setup.js'],
  transform: { '\\.[jt]sx?$': ['babel-jest', { caller: { name: 'metro', platform: 'ios' } }] },
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?(?:openapi-fetch|expo-.*|@assettracker/.*)(?:/|$))',
  ],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
};
