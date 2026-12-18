/**
 * THE settings of the documentation site (apps/docs, `docs.<domain>`, M6-GTM-01). Like the website's site.config.ts:
 * no page spells the product name or an address itself, so when the founder decides the name and the domain only
 * this file (or the matching `NEXT_PUBLIC_DOCS_*` variables at build time) changes.
 *
 * Build-time overrides (each optional; an empty value keeps the default):
 *
 *   NEXT_PUBLIC_DOCS_URL           docsUrl        this site's own address, e.g. "https://docs.trackora.com" (canonical
 *                                                 URLs, sitemap.xml, robots.txt, Open Graph); no trailing slash
 *   NEXT_PUBLIC_DOCS_PRODUCT_NAME  productName    default "Trackora" (decided 2026-12-18, ED-100); another name replaces "Trackora"
 *                                                 in the guides and the API reference too
 *   NEXT_PUBLIC_DOCS_SITE_URL      siteUrl        the public website, e.g. "https://trackora.com" (header and footer)
 *   NEXT_PUBLIC_DOCS_APP_URL       appUrl         the web app, e.g. "https://app.trackora.com" (Sign in)
 *   NEXT_PUBLIC_DOCS_API_URL       apiUrl         the API's base URL the API reference shows as its server, e.g.
 *                                                 "https://app.trackora.com" (empty: the contract's own server)
 *   NEXT_PUBLIC_DOCS_SUPPORT_EMAIL supportEmail   the support mailbox
 *
 * Example: `NEXT_PUBLIC_DOCS_URL=https://docs.trackora.com pnpm --filter @assettracker/docs build`.
 */

export interface DocsConfig {
  /** The product name in titles, headings and the guide text. */
  productName: string;
  /** This site's own origin, without a trailing slash. */
  docsUrl: string;
  /** The public website (apps/site). */
  siteUrl: string;
  /** The web app: Sign in is `${appUrl}/login`. */
  appUrl: string;
  /** The API server the reference names; empty keeps the server of docs/engineering/openapi.yaml. */
  apiUrl: string;
  supportEmail: string;
  /** Open Graph / social preview image, a path under public/. */
  ogImage: string;
}

/** The defaults: the product name Trackora (ED-100); the addresses are placeholders until the domain is decided (F-25). */
export const DEFAULT_DOCS_CONFIG: DocsConfig = {
  productName: 'Trackora',
  docsUrl: 'https://docs.assettrack.com',
  siteUrl: 'https://assettrack.com',
  appUrl: 'http://localhost:3001',
  apiUrl: '',
  supportEmail: 'support@assettrack.com',
  ogImage: '/og.png',
};

/** The `NEXT_PUBLIC_DOCS_*` variables (see the header). */
export interface DocsEnv {
  NEXT_PUBLIC_DOCS_URL?: string | undefined;
  NEXT_PUBLIC_DOCS_PRODUCT_NAME?: string | undefined;
  NEXT_PUBLIC_DOCS_SITE_URL?: string | undefined;
  NEXT_PUBLIC_DOCS_APP_URL?: string | undefined;
  NEXT_PUBLIC_DOCS_API_URL?: string | undefined;
  NEXT_PUBLIC_DOCS_SUPPORT_EMAIL?: string | undefined;
}

const pick = (value: string | undefined, fallback: string) => value?.trim() || fallback;
const origin = (value: string) => value.replace(/\/+$/, '');

/** The configuration with the build-time overrides applied. */
export function resolveDocsConfig(
  env: DocsEnv,
  base: DocsConfig = DEFAULT_DOCS_CONFIG,
): DocsConfig {
  return {
    ...base,
    productName: pick(env.NEXT_PUBLIC_DOCS_PRODUCT_NAME, base.productName),
    docsUrl: origin(pick(env.NEXT_PUBLIC_DOCS_URL, base.docsUrl)),
    siteUrl: origin(pick(env.NEXT_PUBLIC_DOCS_SITE_URL, base.siteUrl)),
    appUrl: origin(pick(env.NEXT_PUBLIC_DOCS_APP_URL, base.appUrl)),
    apiUrl: origin(pick(env.NEXT_PUBLIC_DOCS_API_URL, base.apiUrl)),
    supportEmail: pick(env.NEXT_PUBLIC_DOCS_SUPPORT_EMAIL, base.supportEmail),
  };
}

// Each variable is named in full so Next.js inlines it at build time.
export const docsConfig: DocsConfig = resolveDocsConfig({
  NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
  NEXT_PUBLIC_DOCS_PRODUCT_NAME: process.env.NEXT_PUBLIC_DOCS_PRODUCT_NAME,
  NEXT_PUBLIC_DOCS_SITE_URL: process.env.NEXT_PUBLIC_DOCS_SITE_URL,
  NEXT_PUBLIC_DOCS_APP_URL: process.env.NEXT_PUBLIC_DOCS_APP_URL,
  NEXT_PUBLIC_DOCS_API_URL: process.env.NEXT_PUBLIC_DOCS_API_URL,
  NEXT_PUBLIC_DOCS_SUPPORT_EMAIL: process.env.NEXT_PUBLIC_DOCS_SUPPORT_EMAIL,
});

/** Links out of the docs. */
export const outLinks = {
  site: `${docsConfig.siteUrl}/`,
  login: `${docsConfig.appUrl}/login`,
  signup: `${docsConfig.appUrl}/signup`,
};
