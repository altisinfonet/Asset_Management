import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, resolveSiteConfig } from '@site/config';

describe('site settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('defaults to the placeholders until the founder decides (F-25)', () => {
    const config = resolveSiteConfig({});
    // the API is the app's origin unless set (the edge serves /v1 there)
    expect(config).toEqual({ ...DEFAULT_SITE_CONFIG, apiUrl: 'http://localhost:3001' });
    expect(config.domain).toBe('assettrack.com');
    expect(config.appUrl).toBe('http://localhost:3001');
    expect(
      resolveSiteConfig({ NEXT_PUBLIC_SITE_APP_URL: 'https://app.trackrova.com/' }).apiUrl,
    ).toBe('https://app.trackrova.com');
  });

  it('takes every NEXT_PUBLIC_SITE_* override, tidying the domain and the app URL', () => {
    const config = resolveSiteConfig({
      NEXT_PUBLIC_SITE_PRODUCT_NAME: 'Trackrova',
      NEXT_PUBLIC_SITE_DOMAIN: 'https://trackrova.com/',
      NEXT_PUBLIC_SITE_APP_URL: 'https://app.trackrova.com/',
      NEXT_PUBLIC_SITE_SUPPORT_EMAIL: 'help@trackrova.com',
      NEXT_PUBLIC_SITE_COMPANY_NAME: 'Trackrova Private Limited',
      NEXT_PUBLIC_SITE_CONTACT_ADDRESS: 'Kolkata',
      NEXT_PUBLIC_SITE_API_URL: 'https://api.trackrova.com/',
    });
    expect(config).toMatchObject({
      apiUrl: 'https://api.trackrova.com',
      productName: 'Trackrova',
      domain: 'trackrova.com',
      appUrl: 'https://app.trackrova.com',
      supportEmail: 'help@trackrova.com',
      companyName: 'Trackrova Private Limited',
      contactAddress: 'Kolkata',
    });
  });

  it('ignores an empty override', () => {
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_PRODUCT_NAME: '  ' }).productName).toBe(
      DEFAULT_SITE_CONFIG.productName,
    );
  });

  it('a build with NEXT_PUBLIC_SITE_PRODUCT_NAME=Trackrova shows that name: home page, title, links', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_PRODUCT_NAME', 'Trackrova');
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'trackrova.com');
    vi.stubEnv('NEXT_PUBLIC_SITE_APP_URL', 'https://app.trackrova.com');
    vi.resetModules();
    const { appLinks, siteUrl } = await import('@site/config');
    const { layoutMetadata } = await import('@/components/site-shell');
    const { HomeView, homeMetadata } = await import('@/views/home');
    const metadata = homeMetadata('en');

    expect(siteUrl).toBe('https://trackrova.com');
    expect(appLinks.signup).toBe('https://app.trackrova.com/signup');
    expect(appLinks.help).toBe('https://app.trackrova.com/help');
    expect(layoutMetadata('en').title).toEqual({
      default: 'Trackrova',
      template: '%s | Trackrova',
    });
    expect(metadata.alternates?.canonical).toBe('https://trackrova.com/');

    const html = renderToStaticMarkup(HomeView({ lang: 'en' }));
    expect(html).toContain('Trackrova is a simple asset register');
    expect(html).toContain('href="https://app.trackrova.com/signup"');
    expect(html).toContain('href="https://app.trackrova.com/login"');
    expect(html).not.toContain(DEFAULT_SITE_CONFIG.productName);
  });
});
