import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, resolveSiteConfig } from '@site/config';

describe('site settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('the product name is Trackora by default (ED-100)', () => {
    expect(DEFAULT_SITE_CONFIG.productName).toBe('Trackora');
    expect(resolveSiteConfig({}).productName).toBe('Trackora');
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_PRODUCT_NAME: '' }).productName).toBe('Trackora');
  });

  it('defaults to the placeholders until the founder decides (F-25)', () => {
    const config = resolveSiteConfig({});
    // the API is the app's origin unless set (the edge serves /v1 there)
    expect(config).toEqual({ ...DEFAULT_SITE_CONFIG, apiUrl: 'http://localhost:3001' });
    expect(config.domain).toBe('assettrack.com');
    expect(config.appUrl).toBe('http://localhost:3001');
    expect(
      resolveSiteConfig({ NEXT_PUBLIC_SITE_APP_URL: 'https://app.trackora.com/' }).apiUrl,
    ).toBe('https://app.trackora.com');
  });

  it('takes every NEXT_PUBLIC_SITE_* override, tidying the domain and the app URL', () => {
    const config = resolveSiteConfig({
      NEXT_PUBLIC_SITE_PRODUCT_NAME: 'Acme Assets',
      NEXT_PUBLIC_SITE_DOMAIN: 'https://trackora.com/',
      NEXT_PUBLIC_SITE_APP_URL: 'https://app.trackora.com/',
      NEXT_PUBLIC_SITE_SUPPORT_EMAIL: 'help@trackora.com',
      NEXT_PUBLIC_SITE_COMPANY_NAME: 'Trackora Private Limited',
      NEXT_PUBLIC_SITE_CONTACT_ADDRESS: 'Kolkata',
      NEXT_PUBLIC_SITE_API_URL: 'https://api.trackora.com/',
    });
    expect(config).toMatchObject({
      apiUrl: 'https://api.trackora.com',
      productName: 'Acme Assets',
      domain: 'trackora.com',
      appUrl: 'https://app.trackora.com',
      supportEmail: 'help@trackora.com',
      companyName: 'Trackora Private Limited',
      contactAddress: 'Kolkata',
    });
  });

  it('ignores an empty override', () => {
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_PRODUCT_NAME: '  ' }).productName).toBe(
      DEFAULT_SITE_CONFIG.productName,
    );
  });

  it('a build with NEXT_PUBLIC_SITE_PRODUCT_NAME=Acme Assets shows that name: home page, title, links', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_PRODUCT_NAME', 'Acme Assets');
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'trackora.com');
    vi.stubEnv('NEXT_PUBLIC_SITE_APP_URL', 'https://app.trackora.com');
    vi.resetModules();
    const { appLinks, siteUrl } = await import('@site/config');
    const { layoutMetadata } = await import('@/components/site-shell');
    const { HomeView, homeMetadata } = await import('@/views/home');
    const metadata = homeMetadata('en');

    expect(siteUrl).toBe('https://trackora.com');
    expect(appLinks.signup).toBe('https://app.trackora.com/signup');
    expect(appLinks.help).toBe('https://app.trackora.com/help');
    expect(layoutMetadata('en').title).toEqual({
      default: 'Acme Assets',
      template: '%s | Acme Assets',
    });
    expect(metadata.alternates?.canonical).toBe('https://trackora.com/');

    const html = renderToStaticMarkup(HomeView({ lang: 'en' }));
    expect(html).toContain('Acme Assets is a simple asset register');
    expect(html).toContain('href="https://app.trackora.com/signup"');
    expect(html).toContain('href="https://app.trackora.com/login"');
    expect(html).not.toContain(DEFAULT_SITE_CONFIG.productName);
  });
});
