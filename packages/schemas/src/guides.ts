/**
 * The customer guides (docs/guides/*.md), in order: the one list the web app's Help page and the phone app's Help and
 * support use to link to the guides on the public website, which renders each at `/help/<slug>/` (apps/site,
 * `src/lib/guides.ts`). Guide 10 (the founder's Expo Go test guide) is not for customers and not on the site.
 *
 * Kept by hand: `guides.test.ts` fails when a guide file has no entry here, an entry has no file, or a title differs
 * from the guide's `# ` heading (without a leading "14. ").
 */
export interface GuideLink {
  /** The guide's file name without `.md`, e.g. `03-print-and-apply-labels`; the site's page is /help/<slug>/. */
  slug: string;
  /** The guide's title, as its heading says it. */
  title: string;
}

export const GUIDES: readonly GuideLink[] = [
  { slug: '01-import-your-spreadsheet', title: 'Import your spreadsheet (CSV or Excel)' },
  { slug: '02-import-from-google-admin', title: 'Import from Google Admin (ChromeOS)' },
  { slug: '03-print-and-apply-labels', title: 'Print and apply labels' },
  { slug: '04-run-a-loaner-day', title: 'Run a loaner day' },
  { slug: '05-log-a-repair', title: 'Log a repair' },
  { slug: '06-limit-a-user-to-a-site', title: 'Limit a user to a site (location scoping)' },
  { slug: '07-people-and-logins', title: 'People and logins' },
  { slug: '08-schools-k12-mapping', title: 'Schools (K-12): students, homerooms and carts' },
  { slug: '09-receive-stock', title: 'Receive stock' },
  { slug: '11-stocktake', title: 'Run a stocktake' },
  { slug: '12-set-up-your-organisation', title: 'Set up your organisation' },
  { slug: '13-export-all-your-data', title: 'Export all your data' },
  { slug: '14-software-licences', title: 'Software licences' },
  { slug: '15-migrate-from-snipe-it', title: 'Move from Snipe-IT' },
  { slug: '16-reports', title: 'Reports, the dashboard and book value' },
  { slug: '17-audit-log', title: 'The audit log' },
  { slug: '18-webhooks', title: 'Webhooks: tell another system when something changes' },
  { slug: '19-api-keys', title: 'API keys: let a script or another system use Axemtra' },
  { slug: '20-use-the-api', title: 'Connect a script or another system (the API)' },
  { slug: '21-plans-and-billing', title: 'Plans and billing' },
  { slug: '22-sign-up', title: 'Sign up and create your organisation' },
  { slug: '23-delete-your-account', title: 'Delete your account' },
  { slug: '24-let-support-look-in', title: 'Let support look in' },
  { slug: '25-get-help', title: 'Get help and contact support' },
  { slug: '26-time-zones', title: 'Time zones' },
  {
    slug: '27-country-week-and-financial-year',
    title: "Your organisation's country, week and financial year",
  },
  { slug: '28-language-and-regional-format', title: 'Language and regional format' },
  { slug: '29-phone-notifications', title: 'Notifications on your phone' },
  { slug: '30-slack-and-teams-alerts', title: 'Slack and Microsoft Teams alerts' },
  { slug: '31-receivers-confirmation', title: "The receiver's confirmation" },
];

/** Guide files that are not for customers (not on the website, not in this list). */
export const GUIDES_EXCLUDED: readonly string[] = [
  '10-mobile-app-testing',
  '32-sales-demo-organisation',
];

/** The website's guide index: `${siteUrl}/help/`. */
export function guidesIndexUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/help/`;
}

/** A guide on the website: `${siteUrl}/help/<slug>/`. */
export function guideUrl(siteUrl: string, slug: string): string {
  return `${guidesIndexUrl(siteUrl)}${slug}/`;
}

/**
 * Where Help links the guides (ADR 0013): the documentation site (`docs.<domain>`, apps/docs) when its address is
 * configured, else the public website's /help/ pages, as before. The docs site keeps the guides' file names, so
 * `/help/<slug>/` there is `/guides/<slug>/`.
 */
export interface HelpSites {
  /** The public website, e.g. `https://axemtra.com`. */
  siteUrl: string;
  /** The documentation site, e.g. `https://docs.axemtra.com`; empty or missing: not published yet. */
  docsUrl?: string | undefined;
}

const docsBase = (docsUrl: string | undefined) => (docsUrl ?? '').trim().replace(/\/+$/, '');

/** The guide index Help opens: `${docsUrl}/guides/`, or the website's `/help/`. */
export function helpGuidesIndexUrl({ siteUrl, docsUrl }: HelpSites): string {
  const docs = docsBase(docsUrl);
  return docs ? `${docs}/guides/` : guidesIndexUrl(siteUrl);
}

/** One guide: `${docsUrl}/guides/<slug>/`, or the website's `/help/<slug>/`. */
export function helpGuideUrl(sites: HelpSites, slug: string): string {
  return `${helpGuidesIndexUrl(sites)}${slug}/`;
}
