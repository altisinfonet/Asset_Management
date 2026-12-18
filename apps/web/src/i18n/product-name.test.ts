// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from './messages/en';

const LOCALES = path.join(__dirname, 'locales');

describe('the product name (ED-100)', () => {
  it('is Trackora in English (the page title is built from it)', () => {
    expect(en.app.name).toBe('Trackora');
    expect(en.app.logoAlt).toBe('Trackora logo');
  });

  // en.json is empty: English is the source (messages/*.ts)
  it('is Trackora, never translated, in every language, and the old name is gone', () => {
    for (const file of readdirSync(LOCALES).filter((f) => f.endsWith('.json') && f !== 'en.json')) {
      const text = readFileSync(path.join(LOCALES, file), 'utf8');
      const catalogue = JSON.parse(text) as { app: { name: string } };
      expect(catalogue.app.name, file).toBe('Trackora');
      expect(text, file).not.toMatch(/Asset[ -]Tracker/);
    }
  });
});
