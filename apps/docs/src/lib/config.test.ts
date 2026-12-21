import { describe, expect, it } from 'vitest';
import { DEFAULT_DOCS_CONFIG, resolveDocsConfig } from '@docs/config';
import { publicSpec } from '../../scripts/lib/openapi-public.mjs';
import { OPENAPI_FILE } from './routes';
import { withProductName } from './content';

describe('docs settings: the product name (ED-100)', () => {
  it('is Axemtra by default, and an empty variable keeps it', () => {
    expect(DEFAULT_DOCS_CONFIG.productName).toBe('Axemtra');
    expect(resolveDocsConfig({}).productName).toBe('Axemtra');
    expect(resolveDocsConfig({ NEXT_PUBLIC_DOCS_PRODUCT_NAME: ' ' }).productName).toBe('Axemtra');
  });

  it('can still be overridden at build time', () => {
    expect(resolveDocsConfig({ NEXT_PUBLIC_DOCS_PRODUCT_NAME: 'Acme Assets' }).productName).toBe(
      'Acme Assets',
    );
  });

  it('the guides and the contract are written with Axemtra, so the default changes nothing', () => {
    expect(withProductName('Open Axemtra.')).toBe('Open Axemtra.');
    const spec = publicSpec(OPENAPI_FILE);
    expect(spec.info.title).toBe('Axemtra API');
    const renamed = publicSpec(OPENAPI_FILE, { productName: 'Acme Assets' });
    expect(renamed.info.title).toBe('Acme Assets API');
  });
});

describe('docs settings: the addresses (ED-100, the domain axemtra.com)', () => {
  it('default to axemtra.com; the app stays the local one unless set', () => {
    expect(resolveDocsConfig({})).toMatchObject({
      docsUrl: 'https://docs.axemtra.com',
      siteUrl: 'https://axemtra.com',
      supportEmail: 'support@axemtra.com',
      appUrl: 'http://localhost:3001',
    });
  });

  it('the contract names the Cloud address as its server', () => {
    const spec = publicSpec(OPENAPI_FILE) as {
      servers?: { variables?: { host?: { default?: string } } }[];
    };
    expect(spec.servers?.[0]?.variables?.host?.default).toBe('app.axemtra.com');
  });
});
