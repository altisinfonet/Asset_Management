import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSiteConfig } from '@site/config';
import { docsEnabled, docsPage, guideHref, guidesHref } from './docs-links';

describe('links to the documentation site (ADR 0013)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('without a docs URL the guides stay on /help/ (the default)', () => {
    expect(resolveSiteConfig({}).docsUrl).toBe('');
    expect(docsEnabled('')).toBe(false);
    expect(guidesHref('en', '')).toBe('/help/');
    expect(guidesHref('de', '')).toBe('/de/help/');
    expect(guideHref('03-print-and-apply-labels', '')).toBe('/help/03-print-and-apply-labels/');
  });

  it('with NEXT_PUBLIC_SITE_DOCS_URL every guide link leads to the docs site, in the page language', () => {
    const docsUrl = resolveSiteConfig({
      NEXT_PUBLIC_SITE_DOCS_URL: 'https://docs.trackrova.com/',
    }).docsUrl;
    expect(docsUrl).toBe('https://docs.trackrova.com');
    expect(guidesHref('en', docsUrl)).toBe('https://docs.trackrova.com/guides/');
    expect(guidesHref('ar', docsUrl)).toBe('https://docs.trackrova.com/ar/guides/');
    expect(guideHref('19-api-keys', docsUrl)).toBe(
      'https://docs.trackrova.com/guides/19-api-keys/',
    );
    expect(docsPage('/api/', 'fr', docsUrl)).toBe('https://docs.trackrova.com/fr/api/');
  });

  it('a build with the docs URL: the header says Docs, /help/ forwards, the sitemap leaves /help/ out', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_DOCS_URL', 'https://docs.trackrova.com');
    vi.resetModules();
    const { HelpView } = await import('@/views/help');
    const html = renderToStaticMarkup(HelpView({ lang: 'de' }));
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain('url=https://docs.trackrova.com/de/guides/');
    expect(html).toContain('href="https://docs.trackrova.com/de/guides/"');
    const { default: sitemap } = await import('@/app/sitemap');
    const urls = sitemap().map((entry) => entry.url);
    expect(urls.some((url) => url.includes('/help/'))).toBe(false);
    const { headerLabels } = await import('@/components/site-shell');
    expect(headerLabels('en').docs).toBe('Docs');
  });
});
