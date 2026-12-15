// Fixture of scripts/ci/i18n-check.mjs (apps/web/src/i18n/i18n-check.test.ts): a tiny English source catalogue,
// split over two modules like the web's (an extension-less relative import).
import { more } from './source-more';

export const en = {
  app: { name: 'Asset Tracker', greeting: 'Hello {name}' },
  table: {
    selected_one: '1 row selected',
    selected_other: '{count} rows selected',
  },
  ...more,
} as const;
