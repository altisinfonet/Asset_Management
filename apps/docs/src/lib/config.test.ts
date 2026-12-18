import { describe, expect, it } from 'vitest';
import { DEFAULT_DOCS_CONFIG, resolveDocsConfig } from '@docs/config';
import { publicSpec } from '../../scripts/lib/openapi-public.mjs';
import { OPENAPI_FILE } from './routes';
import { withProductName } from './content';

describe('docs settings: the product name (ED-100)', () => {
  it('is Trackora by default, and an empty variable keeps it', () => {
    expect(DEFAULT_DOCS_CONFIG.productName).toBe('Trackora');
    expect(resolveDocsConfig({}).productName).toBe('Trackora');
    expect(resolveDocsConfig({ NEXT_PUBLIC_DOCS_PRODUCT_NAME: ' ' }).productName).toBe('Trackora');
  });

  it('can still be overridden at build time', () => {
    expect(resolveDocsConfig({ NEXT_PUBLIC_DOCS_PRODUCT_NAME: 'Acme Assets' }).productName).toBe(
      'Acme Assets',
    );
  });

  it('the guides and the contract are written with Trackora, so the default changes nothing', () => {
    expect(withProductName('Open Trackora.')).toBe('Open Trackora.');
    const spec = publicSpec(OPENAPI_FILE);
    expect(spec.info.title).toBe('Trackora API');
    const renamed = publicSpec(OPENAPI_FILE, { productName: 'Acme Assets' });
    expect(renamed.info.title).toBe('Acme Assets API');
  });
});
