/**
 * The order and grouping of the pages in the sidebar. The pages themselves are the Markdown files (src/lib/content.ts);
 * this file only says where each one goes. `content.test.ts` fails when a public guide or a developer page is in no
 * group, in two groups, or when a group names a file that does not exist, so a new guide cannot be forgotten.
 */

/** A group of pages: its label key (src/i18n, `groups.<key>`) and the file names without `.md`, in order. */
export interface NavGroup {
  key: string;
  slugs: readonly string[];
}

/** The user guides by topic (docs/guides). */
export const GUIDE_GROUPS: readonly NavGroup[] = [
  { key: 'gettingStarted', slugs: ['22-sign-up', '12-set-up-your-organisation'] },
  {
    key: 'assetsCustody',
    slugs: ['08-schools-k12-mapping', '31-receivers-confirmation', '05-log-a-repair'],
  },
  { key: 'labelsScanning', slugs: ['03-print-and-apply-labels'] },
  { key: 'stockLicences', slugs: ['09-receive-stock', '14-software-licences'] },
  { key: 'loansStocktakes', slugs: ['04-run-a-loaner-day', '11-stocktake'] },
  { key: 'reportsExports', slugs: ['16-reports', '13-export-all-your-data'] },
  {
    key: 'imports',
    slugs: [
      '01-import-your-spreadsheet',
      '02-import-from-google-admin',
      '15-migrate-from-snipe-it',
    ],
  },
  {
    key: 'settingsAdmin',
    slugs: [
      '07-people-and-logins',
      '06-limit-a-user-to-a-site',
      '26-time-zones',
      '27-country-week-and-financial-year',
      '28-language-and-regional-format',
      '29-phone-notifications',
      '30-slack-and-teams-alerts',
      '18-webhooks',
      '19-api-keys',
      '20-use-the-api',
    ],
  },
  { key: 'plansBilling', slugs: ['21-plans-and-billing'] },
  {
    key: 'securitySupport',
    slugs: ['17-audit-log', '24-let-support-look-in', '25-get-help', '23-delete-your-account'],
  },
];

/** The developer pages (docs/developers); `README` is the section's home page (`/developers/`). */
export const DEVELOPER_GROUPS: readonly NavGroup[] = [
  { key: 'devStart', slugs: ['README', 'getting-started', 'authentication'] },
  {
    key: 'devBehaviour',
    slugs: [
      'errors',
      'pagination',
      'idempotency',
      'etag-and-if-match',
      'webhooks',
      'rate-limits',
      'deprecation-policy',
    ],
  },
  { key: 'devReference', slugs: ['changelog'] },
];

/** The guides shown on the home page. */
export const POPULAR_GUIDES: readonly string[] = [
  '12-set-up-your-organisation',
  '01-import-your-spreadsheet',
  '03-print-and-apply-labels',
  '04-run-a-loaner-day',
];

/**
 * Guide files that are not for customers: 10 is the founder's Expo Go test guide (a development set-up), 32 is our
 * own team's guide to the sales demo organisation (an operator tool).
 */
export const EXCLUDED_GUIDES: ReadonlySet<string> = new Set([
  '10-mobile-app-testing',
  '32-sales-demo-organisation',
]);
