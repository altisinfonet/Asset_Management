import { readdirSync } from 'fs';
import { join } from 'path';
import appConfig from '../../app.json';
import {
  APP_NAME,
  CLOUD_API_URL,
  CLOUD_DOCS_URL,
  CLOUD_SITE_URL,
  configuredDocsUrl,
  configuredServerUrl,
  configuredSiteUrl,
  readAppLinks,
} from './config';

describe('configuredServerUrl (plan decision 32: one Cloud address, built in)', () => {
  it('is the Cloud address unless EXPO_PUBLIC_API_URL says otherwise', () => {
    expect(CLOUD_API_URL).toMatch(/^https:\/\//);
    expect(configuredServerUrl(undefined, false)).toBe(CLOUD_API_URL);
    expect(configuredServerUrl('  ', true)).toBe(CLOUD_API_URL);
  });

  it('takes a development address from EXPO_PUBLIC_API_URL, normalised', () => {
    expect(configuredServerUrl('http://192.168.1.101:3001/', true)).toBe(
      'http://192.168.1.101:3001',
    );
    expect(configuredServerUrl('staging.example.org/v1', false)).toBe(
      'https://staging.example.org',
    );
  });

  it('ignores plain http:// in a release build and an unusable value', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(configuredServerUrl('http://192.168.1.101:3001', false)).toBe(CLOUD_API_URL);
    expect(configuredServerUrl('ftp://x.example', true)).toBe(CLOUD_API_URL);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe('configuredSiteUrl (the public website: Help and support opens its guides, ED-83)', () => {
  it('is the Cloud website unless EXPO_PUBLIC_SITE_URL says otherwise', () => {
    expect(CLOUD_SITE_URL).toMatch(/^https:\/\//);
    expect(configuredSiteUrl(undefined, false)).toBe(CLOUD_SITE_URL);
    expect(configuredSiteUrl('http://192.168.1.101:3005/', true)).toBe('http://192.168.1.101:3005');
  });

  it('ignores plain http:// in a release build', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(configuredSiteUrl('http://192.168.1.101:3005', false)).toBe(CLOUD_SITE_URL);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('configuredDocsUrl (the documentation site, ADR 0013)', () => {
  it('is empty until the docs site is published, so Help opens the website', () => {
    expect(CLOUD_DOCS_URL).toBe('');
    expect(configuredDocsUrl(undefined, false)).toBe('');
    expect(configuredDocsUrl('http://192.168.1.101:3006/', true)).toBe('http://192.168.1.101:3006');
  });
});

describe('the product name (ED-100)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const appJson = require('../../app.json') as {
    expo: {
      name: string;
      locales: Record<string, string>;
      ios: { bundleIdentifier: string };
      android: { package: string };
    };
  };

  it('the store id is com.axemtra.app on both platforms (founder 2026-12-18; permanent after the first upload)', () => {
    expect(appJson.expo.ios.bundleIdentifier).toBe('com.axemtra.app');
    expect(appJson.expo.android.package).toBe('com.axemtra.app');
  });

  it('the built-in Cloud addresses are on axemtra.com', () => {
    expect(CLOUD_API_URL).toBe('https://app.axemtra.com');
    expect(CLOUD_SITE_URL).toBe('https://axemtra.com');
  });

  it('is Axemtra: the name under the icon, the in-app name, and every language', () => {
    expect(appJson.expo.name).toBe('Axemtra');
    expect(APP_NAME).toBe('Axemtra');
    // every language file of the native texts (ar, bn, de, es, fr, hi)
    const langs = readdirSync(join(__dirname, '../../locales'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''));
    expect(langs).toEqual(expect.arrayContaining(['ar', 'bn', 'de', 'es', 'fr', 'hi']));
    for (const lang of langs) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const file = require(`../../locales/${lang}.json`) as {
        ios: Record<string, string>;
        android?: Record<string, string>;
      };
      const text = JSON.stringify(file);
      expect(text).not.toMatch(/Asset Tracker/);
      if (file.ios.CFBundleDisplayName) expect(file.ios.CFBundleDisplayName).toBe('Axemtra');
      if (file.android?.app_name) expect(file.android.app_name).toBe('Axemtra');
    }
  });
});

describe('app.json links (the stores refuse an app without a reachable privacy policy)', () => {
  it('links the published English privacy policy on the website', () => {
    expect(readAppLinks(appConfig.expo.extra).privacy).toBe(`${CLOUD_SITE_URL}/privacy/`);
  });
});
