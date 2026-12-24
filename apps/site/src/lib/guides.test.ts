import { readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getGuide, listGuides, rewriteHref, rewriteImage, slugify } from './guides';

describe('help guides from docs/guides', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('lists the public guides in order, without the Expo Go test guide', () => {
    const guides = listGuides();
    // every numbered guide in docs/guides except the Expo Go test guide and the sales demo guide (our own team)
    const internal = ['10-mobile-app-testing.md', '32-sales-demo-organisation.md'];
    const files = readdirSync(path.resolve(import.meta.dirname, '../../../../docs/guides')).filter(
      (f) => /^\d{2}-.*\.md$/.test(f) && !internal.includes(f),
    );
    expect(guides).toHaveLength(files.length);
    expect(files.length).toBeGreaterThanOrEqual(24);
    expect(guides[0]).toMatchObject({ slug: '01-import-your-spreadsheet', number: 1 });
    expect(guides.map((g) => g.slug)).not.toContain('10-mobile-app-testing');
    expect(guides.map((g) => g.slug)).not.toContain('32-sales-demo-organisation');
    for (const guide of guides) {
      expect(guide.title).not.toMatch(/^\d/);
      expect(guide.description.length).toBeGreaterThan(20);
    }
  });

  it('rewrites links: guides to help pages, repository documents to text', () => {
    expect(rewriteHref('03-print-and-apply-labels.md')).toBe('/help/03-print-and-apply-labels/');
    expect(rewriteHref('21-plans-and-billing.md#when-you-get-close-to-the-limit')).toBe(
      '/help/21-plans-and-billing/#when-you-get-close-to-the-limit',
    );
    expect(rewriteHref('10-mobile-app-testing.md')).toBeNull();
    expect(rewriteHref('../getting-started.md')).toBeNull();
    expect(rewriteHref('tools/README.md')).toBeNull();
    expect(rewriteHref('#what-each-role-sees')).toBe('#what-each-role-sees');
    expect(rewriteHref('https://example.com/x')).toBe('https://example.com/x');
    expect(rewriteImage('img/03-labels-select.png')).toBe('/help/img/03-labels-select.png');
  });

  it('makes GitHub-style heading anchors', () => {
    expect(slugify('1. Choose the assets')).toBe('1-choose-the-assets');
    expect(slugify('When you get close to the limit')).toBe('when-you-get-close-to-the-limit');
  });

  it('renders a guide: anchors, screenshots, links, wide tables in a scroll box, no .md links', () => {
    const guide = getGuide('03-print-and-apply-labels');
    expect(guide).not.toBeNull();
    const html = guide!.html;
    expect(html).toContain('<h2 id="before-you-start">');
    expect(html).toContain('src="/help/img/03-labels-select.png"');
    expect(html).toContain('<div class="table-wrap" tabindex="0"><table>');
    expect(html).not.toMatch(/href="[^"]*\.md/);
    expect(html).not.toMatch(/<h1/);
  });

  it('returns null for an unknown or excluded guide', () => {
    expect(getGuide('99-nothing')).toBeNull();
    expect(getGuide('10-mobile-app-testing')).toBeNull();
    expect(getGuide('../secret')).toBeNull();
  });

  it('shows the configured product name in the guide text', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_PRODUCT_NAME', 'Acme Assets');
    vi.resetModules();
    const fresh = await import('./guides');
    const all = fresh.listGuides().map((g) => fresh.getGuide(g.slug)!);
    const text = all.map((g) => `${g.title} ${g.description} ${g.html}`).join('\n');
    expect(text).toContain('Acme Assets');
    expect(text).not.toContain('Axemtra');
  });
});
