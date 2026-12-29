import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, resolveSiteConfig } from '@site/config';

describe('site settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('the product name is Axemtra by default (ED-100)', () => {
    expect(DEFAULT_SITE_CONFIG.productName).toBe('Axemtra');
    expect(resolveSiteConfig({}).productName).toBe('Axemtra');
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_PRODUCT_NAME: '' }).productName).toBe('Axemtra');
  });

  it('defaults to the domain axemtra.com (ED-100); the app is the local one unless set', () => {
    const config = resolveSiteConfig({});
    // the API is the app's origin unless set (the edge serves /v1 there)
    expect(config).toEqual({ ...DEFAULT_SITE_CONFIG, apiUrl: 'http://localhost:3001' });
    expect(config.domain).toBe('axemtra.com');
    expect(config.supportEmail).toBe('support@axemtra.com');
    expect(config.companyCin).toBe('U72300WB2013PTC194891');
    expect(config.appUrl).toBe('http://localhost:3001');
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_APP_URL: 'https://app.axemtra.com/' }).apiUrl).toBe(
      'https://app.axemtra.com',
    );
  });

  it('takes every NEXT_PUBLIC_SITE_* override, tidying the domain and the app URL', () => {
    const config = resolveSiteConfig({
      NEXT_PUBLIC_SITE_PRODUCT_NAME: 'Acme Assets',
      NEXT_PUBLIC_SITE_DOMAIN: 'https://acme-assets.example/',
      NEXT_PUBLIC_SITE_APP_URL: 'https://app.acme-assets.example/',
      NEXT_PUBLIC_SITE_SUPPORT_EMAIL: 'help@acme-assets.example',
      NEXT_PUBLIC_SITE_COMPANY_NAME: 'Acme Assets Private Limited',
      NEXT_PUBLIC_SITE_COMPANY_CIN: 'L00000WB2000PLC000000',
      NEXT_PUBLIC_SITE_CONTACT_ADDRESS: 'Kolkata',
      NEXT_PUBLIC_SITE_API_URL: 'https://api.acme-assets.example/',
    });
    expect(config).toMatchObject({
      apiUrl: 'https://api.acme-assets.example',
      productName: 'Acme Assets',
      domain: 'acme-assets.example',
      appUrl: 'https://app.acme-assets.example',
      supportEmail: 'help@acme-assets.example',
      companyName: 'Acme Assets Private Limited',
      companyCin: 'L00000WB2000PLC000000',
      contactAddress: 'Kolkata',
    });
  });

  it('the footer and the contact page show the company CIN; an empty one shows no line', async () => {
    const { siteConfig } = await import('@site/config');
    const { SiteFooter } = await import('@/components/site-footer');
    const { ContactView } = await import('@/views/contact');
    const render = () => [
      renderToStaticMarkup(SiteFooter({ lang: 'en' })),
      renderToStaticMarkup(ContactView({ lang: 'en' })),
    ];
    for (const html of render()) expect(html).toContain(`CIN ${DEFAULT_SITE_CONFIG.companyCin}`);
    const cin = siteConfig.companyCin;
    siteConfig.companyCin = '';
    try {
      for (const html of render()) expect(html).not.toContain('company-cin');
    } finally {
      siteConfig.companyCin = cin;
    }
  });

  it('ignores an empty override', () => {
    expect(resolveSiteConfig({ NEXT_PUBLIC_SITE_PRODUCT_NAME: '  ' }).productName).toBe(
      DEFAULT_SITE_CONFIG.productName,
    );
  });

  it('a build with NEXT_PUBLIC_SITE_PRODUCT_NAME=Acme Assets shows that name: home page, title, links', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_PRODUCT_NAME', 'Acme Assets');
    vi.stubEnv('NEXT_PUBLIC_SITE_DOMAIN', 'acme-assets.example');
    vi.stubEnv('NEXT_PUBLIC_SITE_APP_URL', 'https://app.acme-assets.example');
    vi.resetModules();
    const { appLinks, siteUrl } = await import('@site/config');
    const { layoutMetadata } = await import('@/components/site-shell');
    const { HomeView, homeMetadata } = await import('@/views/home');
    const metadata = homeMetadata('en');

    expect(siteUrl).toBe('https://acme-assets.example');
    expect(appLinks.signup).toBe('https://app.acme-assets.example/signup');
    expect(appLinks.help).toBe('https://app.acme-assets.example/help');
    expect(layoutMetadata('en').title).toEqual({
      default: 'Acme Assets',
      template: '%s | Acme Assets',
    });
    expect(metadata.alternates?.canonical).toBe('https://acme-assets.example/');

    const html = renderToStaticMarkup(HomeView({ lang: 'en' }));
    expect(html).toContain('Acme Assets is a simple asset register');
    expect(html).toContain('href="https://app.acme-assets.example/signup"');
    expect(html).toContain('href="https://app.acme-assets.example/login"');
    expect(html).not.toContain(DEFAULT_SITE_CONFIG.productName);
    expect(html).not.toContain(DEFAULT_SITE_CONFIG.domain);
  });
});
