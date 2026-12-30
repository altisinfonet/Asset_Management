import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG } from '@site/config';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * Files allowed to spell the default name: the settings themselves, and the guide renderer, which replaces the
 * name the guides are written with (docs/guides) by the configured one.
 */
const ALLOWED = new Set(['site.config.ts', path.join('src', 'lib', 'guides.ts')]);

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name))
    .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
    .filter((file) => !/\.test\.tsx?$/.test(file));
}

describe('brand facts come only from site.config.ts', () => {
  const files = [...sources('src'), 'site.config.ts'].filter((file) => !ALLOWED.has(file));

  it.each([
    ['product name', DEFAULT_SITE_CONFIG.productName],
    ['domain', DEFAULT_SITE_CONFIG.domain],
    ['support email', DEFAULT_SITE_CONFIG.supportEmail],
    ['security email', DEFAULT_SITE_CONFIG.securityEmail],
    ['company name', DEFAULT_SITE_CONFIG.companyName],
    ['company CIN', DEFAULT_SITE_CONFIG.companyCin],
    ['app URL', DEFAULT_SITE_CONFIG.appUrl],
  ])('no page or component spells the %s', (_label, value) => {
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((file) =>
      readFileSync(path.join(ROOT, file), 'utf8').includes(value),
    );
    expect(offenders).toEqual([]);
  });
});
