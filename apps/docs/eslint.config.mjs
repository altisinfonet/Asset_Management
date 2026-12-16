import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import { base } from '../../eslint.config.mjs';

const config = [
  ...base,
  ...nextCoreWebVitals,
  { ignores: ['out-*/**', 'public/guides/**', 'public/downloads/**', 'public/api-reference/**'] },
  {
    files: ['scripts/**/*.mjs', 'e2e/**/*.ts', 'playwright.config.ts'],
    rules: { '@typescript-eslint/no-unused-vars': 'off' },
  },
];

export default config;
