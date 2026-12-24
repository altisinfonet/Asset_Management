import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GUIDES,
  GUIDES_EXCLUDED,
  guideUrl,
  guidesIndexUrl,
  helpGuideUrl,
  helpGuidesIndexUrl,
} from './guides.js';

const GUIDES_DIR = path.resolve(import.meta.dirname, '../../../docs/guides');

/** The guide files, without `.md`, in order. */
function guideFiles(): string[] {
  return readdirSync(GUIDES_DIR)
    .filter((file) => /^\d{2}-[a-z0-9-]+\.md$/.test(file))
    .map((file) => file.replace(/\.md$/, ''))
    .sort();
}

/** The `# ` heading of a guide, without a leading "14. " (as the website shows it). */
function heading(slug: string): string {
  const source = readFileSync(path.join(GUIDES_DIR, `${slug}.md`), 'utf8');
  const line = /^# (.+)$/m.exec(source)?.[1] ?? '';
  return line.replace(/^\d+\.\s+/, '').trim();
}

describe('the guide list (Help in the web and phone apps)', () => {
  it('has an entry for every guide in docs/guides except the excluded ones, in order, and nothing else', () => {
    const files = guideFiles().filter((slug) => !GUIDES_EXCLUDED.includes(slug));
    expect(files.length).toBeGreaterThan(20);
    expect(GUIDES.map((g) => g.slug)).toEqual(files);
  });

  it("each title is the guide's heading", () => {
    for (const guide of GUIDES) expect(guide.title, guide.slug).toBe(heading(guide.slug));
  });

  it('the excluded guides exist (guide 10, the Expo Go test guide; guide 32, the sales demo, for our own team)', () => {
    for (const slug of GUIDES_EXCLUDED) expect(guideFiles()).toContain(slug);
  });

  it('links to the website: /help/ and /help/<slug>/, without a double slash', () => {
    expect(guidesIndexUrl('https://site.example/')).toBe('https://site.example/help/');
    expect(guideUrl('http://localhost:3005', '03-print-and-apply-labels')).toBe(
      'http://localhost:3005/help/03-print-and-apply-labels/',
    );
  });
});

describe('Help links with the documentation site (ADR 0013)', () => {
  it('lead to the docs site when its address is set', () => {
    const sites = { siteUrl: 'https://site.example', docsUrl: 'https://docs.site.example/' };
    expect(helpGuidesIndexUrl(sites)).toBe('https://docs.site.example/guides/');
    expect(helpGuideUrl(sites, '19-api-keys')).toBe(
      'https://docs.site.example/guides/19-api-keys/',
    );
  });

  it('fall back to the website when it is not set', () => {
    for (const docsUrl of [undefined, '', '  ']) {
      const sites = { siteUrl: 'https://site.example', docsUrl };
      expect(helpGuidesIndexUrl(sites)).toBe('https://site.example/help/');
      expect(helpGuideUrl(sites, '19-api-keys')).toBe('https://site.example/help/19-api-keys/');
    }
  });
});
