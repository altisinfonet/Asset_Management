// Unit tests: jest-expo (the preset matching the Expo SDK) + React Native Testing Library.
// pnpm keeps packages under node_modules/.pnpm/<name>@<version>/node_modules/<name>, so the usual
// "transform React Native packages" exception must also allow the `.pnpm/<...>/node_modules/` hop.
const transformed = [
  '(jest-)?react-native',
  '@react-native(-community)?',
  'expo(nent)?',
  '@expo(nent)?/.*',
  '@expo-google-fonts/.*',
  'expo-.*',
  'react-navigation',
  '@react-navigation/.*',
].join('|');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['**/src/**/*.test.ts?(x)'],
  // src/integration runs against a live API with its own config (jest.integration.config.js)
  testPathIgnorePatterns: ['/node_modules/', '/src/integration/'],
  setupFiles: ['<rootDir>/jest.setup.js'],
  transformIgnorePatterns: [
    `node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?(?:${transformed})(?:/|$))`,
  ],
  clearMocks: true,
  // The first component test of a file renders React Native for the first time: its lazily required
  // modules are transformed and evaluated INSIDE that test, about 3 s on an idle 4-vCPU Linux runner.
  // In the root `turbo run lint typecheck test build` the same test runs next to the web build, tsc and
  // ESLint and took over jest's default 5 s (AUDIT B.42); later tests of the file take milliseconds.
  testTimeout: 30_000,
  // On GitHub Actions a failed test is also written as an annotation, which the run page shows without
  // a login (the job log needs one); B.42 did the same for the API e2e steps.
  reporters: process.env.GITHUB_ACTIONS ? ['default', 'github-actions'] : ['default'],
};
