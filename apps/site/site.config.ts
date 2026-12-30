/**
 * THE settings of the public website (M6-GTM-01, F-25). The product name, the domain and every other brand fact the
 * pages show come from here, so when the company details are decided (the name is Axemtra and the domain axemtra.com,
 * ED-100), only this file (or the matching `NEXT_PUBLIC_SITE_*` variables at build time) changes. No page spells the
 * product name or the domain itself (a unit test checks the sources).
 *
 * Build-time overrides (each optional; an empty value keeps the default):
 *
 *   NEXT_PUBLIC_SITE_PRODUCT_NAME    productName      default "Axemtra" (ED-100)
 *   NEXT_PUBLIC_SITE_DOMAIN          domain           e.g. "axemtra.com" (no scheme)
 *   NEXT_PUBLIC_SITE_APP_URL         appUrl           e.g. "https://app.axemtra.com" (no trailing slash)
 *   NEXT_PUBLIC_SITE_SUPPORT_EMAIL   supportEmail
 *   NEXT_PUBLIC_SITE_COMPANY_NAME    companyName      the legal entity in the footer and the legal pages
 *   NEXT_PUBLIC_SITE_COMPANY_CIN     companyCin       its Corporate Identification Number (footer, contact page, legal pages)
 *   NEXT_PUBLIC_SITE_CONTACT_ADDRESS contactAddress   the registered postal address
 *   NEXT_PUBLIC_SITE_API_URL         apiUrl           e.g. "https://app.axemtra.com" (no trailing slash; default:
 *                                                     the app's URL, where the edge serves the API under /v1)
 *   NEXT_PUBLIC_SITE_DOCS_URL        docsUrl          the documentation site (apps/docs), e.g. "https://docs.axemtra.com"
 *                                                     (no trailing slash). Set: the header's "Docs" and every guide link
 *                                                     lead there, and /help/... forwards to it. Empty (the default): the
 *                                                     guides stay on this site's /help/ pages.
 *
 * Example: `NEXT_PUBLIC_SITE_DOMAIN=axemtra.com pnpm --filter @assettracker/site build`.
 */

export interface SiteConfig {
  /** The product name in titles, headings and text. */
  productName: string;
  /** The public domain of this website, without scheme (canonical URLs, sitemap.xml, robots.txt). */
  domain: string;
  /** The web app's base URL: sign-up is `${appUrl}/signup`, sign-in `${appUrl}/login`. */
  appUrl: string;
  /**
   * The API's base URL as the visitor's browser reaches it: the pricing pages read the live prices from
   * `${apiUrl}/v1/public/prices` (0.8.1). Empty: the app's URL (the edge serves the API under the app's origin). The
   * API answers CORS to the website's origin (its `SITE_URL` setting), and any Content-Security-Policy the website's
   * edge sends must allow this origin in `connect-src`.
   */
  apiUrl: string;
  /** The support mailbox (contact page, legal pages, delete-account page). */
  supportEmail: string;
  /**
   * Where a weakness is reported (Security page). `public/.well-known/security.txt` names it too
   * (src/lib/security-txt.test.ts keeps the two together). The support mailbox for now (founder 2026-12-30); a
   * separate `security@` address can replace it later in both places.
   */
  securityEmail: string;
  /** The legal entity that runs the service (footer copyright, privacy policy, terms). */
  companyName: string;
  /**
   * The company's Corporate Identification Number, which India's Companies Act (section 12) wants on its website
   * (footer and contact page). Empty: no line.
   */
  companyCin: string;
  /** The registered postal address of the company (legal pages, contact page). */
  contactAddress: string;
  /** Open Graph / social preview image, a path under public/. */
  ogImage: string;
  /**
   * Where the cloud service is hosted (ISO 3166 country code), as the security and privacy pages say it; each
   * language names the country in its own words (`Intl.DisplayNames`: India, भारत, Indien).
   */
  hostingCountry: string;
  /**
   * The documentation site's address (apps/docs, `docs.<domain>`), or empty while it is not published: then the guides
   * are this site's /help/ pages, as before. See src/lib/docs-links.ts.
   */
  docsUrl: string;
}

/** The defaults: the product name Axemtra and the domain axemtra.com (ED-100); the company and its Salt Lake address from altisinfonet.com, founder 2026-12-23. */
export const DEFAULT_SITE_CONFIG: SiteConfig = {
  productName: 'Axemtra',
  domain: 'axemtra.com',
  appUrl: 'http://localhost:3001',
  apiUrl: '',
  supportEmail: 'support@axemtra.com',
  securityEmail: 'support@axemtra.com',
  companyName: 'Altis Infonet Private Limited',
  companyCin: 'U72300WB2013PTC194891',
  contactAddress:
    'GP Block, Sector V, SDF Building, Module 335, 2nd Floor, Salt Lake City, Kolkata 700091, West Bengal, India',
  ogImage: '/og.png',
  hostingCountry: 'IN',
  docsUrl: '',
};

/** The `NEXT_PUBLIC_SITE_*` variables (see the header). */
export interface SiteEnv {
  NEXT_PUBLIC_SITE_PRODUCT_NAME?: string | undefined;
  NEXT_PUBLIC_SITE_DOMAIN?: string | undefined;
  NEXT_PUBLIC_SITE_APP_URL?: string | undefined;
  NEXT_PUBLIC_SITE_SUPPORT_EMAIL?: string | undefined;
  NEXT_PUBLIC_SITE_COMPANY_NAME?: string | undefined;
  NEXT_PUBLIC_SITE_COMPANY_CIN?: string | undefined;
  NEXT_PUBLIC_SITE_CONTACT_ADDRESS?: string | undefined;
  NEXT_PUBLIC_SITE_API_URL?: string | undefined;
  NEXT_PUBLIC_SITE_DOCS_URL?: string | undefined;
}

const pick = (value: string | undefined, fallback: string) => value?.trim() || fallback;

/** The configuration with the build-time overrides applied. */
export function resolveSiteConfig(
  env: SiteEnv,
  base: SiteConfig = DEFAULT_SITE_CONFIG,
): SiteConfig {
  const appUrl = pick(env.NEXT_PUBLIC_SITE_APP_URL, base.appUrl).replace(/\/+$/, '');
  return {
    ...base,
    productName: pick(env.NEXT_PUBLIC_SITE_PRODUCT_NAME, base.productName),
    domain: pick(env.NEXT_PUBLIC_SITE_DOMAIN, base.domain)
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, ''),
    appUrl,
    apiUrl: pick(env.NEXT_PUBLIC_SITE_API_URL, base.apiUrl || appUrl).replace(/\/+$/, ''),
    supportEmail: pick(env.NEXT_PUBLIC_SITE_SUPPORT_EMAIL, base.supportEmail),
    companyName: pick(env.NEXT_PUBLIC_SITE_COMPANY_NAME, base.companyName),
    companyCin: pick(env.NEXT_PUBLIC_SITE_COMPANY_CIN, base.companyCin),
    contactAddress: pick(env.NEXT_PUBLIC_SITE_CONTACT_ADDRESS, base.contactAddress),
    docsUrl: pick(env.NEXT_PUBLIC_SITE_DOCS_URL, base.docsUrl).replace(/\/+$/, ''),
  };
}

// Each variable is named in full so Next.js inlines it at build time.
export const siteConfig: SiteConfig = resolveSiteConfig({
  NEXT_PUBLIC_SITE_PRODUCT_NAME: process.env.NEXT_PUBLIC_SITE_PRODUCT_NAME,
  NEXT_PUBLIC_SITE_DOMAIN: process.env.NEXT_PUBLIC_SITE_DOMAIN,
  NEXT_PUBLIC_SITE_APP_URL: process.env.NEXT_PUBLIC_SITE_APP_URL,
  NEXT_PUBLIC_SITE_SUPPORT_EMAIL: process.env.NEXT_PUBLIC_SITE_SUPPORT_EMAIL,
  NEXT_PUBLIC_SITE_COMPANY_NAME: process.env.NEXT_PUBLIC_SITE_COMPANY_NAME,
  NEXT_PUBLIC_SITE_COMPANY_CIN: process.env.NEXT_PUBLIC_SITE_COMPANY_CIN,
  NEXT_PUBLIC_SITE_CONTACT_ADDRESS: process.env.NEXT_PUBLIC_SITE_CONTACT_ADDRESS,
  NEXT_PUBLIC_SITE_API_URL: process.env.NEXT_PUBLIC_SITE_API_URL,
  NEXT_PUBLIC_SITE_DOCS_URL: process.env.NEXT_PUBLIC_SITE_DOCS_URL,
});

/** The site's own origin, e.g. `https://axemtra.com`. */
export const siteUrl = `https://${siteConfig.domain}`;

/** Sign-up, sign-in and Help and support links into the web app. */
export const appLinks = {
  signup: `${siteConfig.appUrl}/signup`,
  login: `${siteConfig.appUrl}/login`,
  /** The app itself (signed-in users find Help and support in its menu). */
  app: `${siteConfig.appUrl}/`,
  /** Help and support in the app (an anonymous visitor signs in first and comes back to it). */
  help: `${siteConfig.appUrl}/help`,
};

/**
 * The FALLBACK prices of the card plans, in rupees before GST (18 %, added at checkout): plan decision 34 of
 * docs/02_product_plan.md (2026-12-10), the prices the price list was seeded with. Since 0.8.1 the website shows the
 * prices the app charges: the visitor's browser reads the operator's price list (the console's Prices page,
 * `GET /v1/public/prices` at `apiUrl`) and shows it in the visitor's currency. These rupee prices are only what the
 * page shows before that answer arrives (they are in the static HTML) and when the API cannot be reached; keep them
 * near the console's INR prices. `src/lib/plans.test.ts` checks them against decision 34.
 * Plan LIMITS are not here: they come from the API's plan table (src/lib/plans.ts, checked by the same test).
 */
export const PRICES_INR = {
  starter: { monthly: 3499, yearly: 34990 },
  pro: { monthly: 10999, yearly: 109990 },
} as const;
