// The app against a live API (src/integration), two projects:
// - `live-js` (*.test.ts): the app's JavaScript in plain Node with its real `fetch` (the jest-expo preset
//   replaces `fetch` with a mock, which is right for unit tests but not here). Same Babel transform and
//   native-module mocks as the unit tests.
// - `live-screens` (*.test.tsx): the real app (expo-router, src/app) rendered with React Native Testing
//   Library in jest-expo, its requests going to the live API through Node's fetch (jest.live-env.js).
const unit = require('./jest.config.js');

// The unit run's exceptions plus what rendering the whole router needs.
const screensTransformed = [
  '(jest-)?react-native',
  '@react-native(-community)?',
  'expo(nent)?',
  '@expo(nent)?/.*',
  '@expo-google-fonts/.*',
  'expo-.*',
  'react-navigation',
  '@react-navigation/.*',
  'standard-navigation',
  'openapi-fetch',
  '@(?:assettracker|axemtra)/.*',
].join('|');

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: 'live-js',
      testEnvironment: 'node',
      testMatch: ['**/src/integration/**/*.test.ts'],
      setupFiles: ['<rootDir>/jest.setup.js'],
      transform: { '\\.[jt]sx?$': ['babel-jest', { caller: { name: 'metro', platform: 'ios' } }] },
      transformIgnorePatterns: [
        'node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?(?:openapi-fetch|expo-.*|@assettracker/.*|@axemtra/.*)(?:/|$))',
      ],
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
    },
    {
      ...unit,
      displayName: 'live-screens',
      testEnvironment: '<rootDir>/jest.live-env.js',
      testMatch: ['**/src/integration/**/*.test.tsx'],
      testPathIgnorePatterns: ['/node_modules/'],
      transformIgnorePatterns: [
        `node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?(?:${screensTransformed})(?:/|$))`,
      ],
    },
  ],
};
