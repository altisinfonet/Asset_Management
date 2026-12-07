import { describe, expect, it } from 'vitest';
import { MASKED, isKeyHeader, maskProfile, maskSamples, secretColumns } from './secrets.js';

describe('licence import secrets (ED-66): which columns are masked', () => {
  it('a header that names a key is a key, whatever its spelling', () => {
    for (const h of [
      'Key',
      'Product Key',
      'product_key',
      'Licence key',
      'LICENSE KEY',
      'Serial',
      'Serial number',
      'Serial key',
      'Activation key',
      'Activation code',
      'CD-Key (Office)',
      'Windows keys',
    ])
      expect(isKeyHeader(h), h).toBe(true);
    for (const h of ['Product', 'Seats', 'Keyboard', 'Monkey', 'Expiration Date', 'Notes'])
      expect(isKeyHeader(h), h).toBe(false);
  });

  it('masks the column mapped to the key and every key-named column of a licence import', () => {
    const job = {
      entity_type: 'license',
      headers: ['Product', 'Code', 'Product Key', 'Seats'],
      // "Code" is mapped to the key; "Product Key" is left unmapped (or mapped elsewhere): both masked
      mapping: {
        columns: [
          { index: 0, target: 'name' },
          { index: 1, target: 'key' },
          { index: 2, target: null },
          { index: 3, target: 'seats' },
        ],
      },
    };
    expect([...secretColumns(job)].sort()).toEqual([1, 2]);
    // before any mapping: the header alone
    expect([...secretColumns({ ...job, mapping: null })]).toEqual([2]);
  });

  it('other import types keep every column (an asset or seat import has no key)', () => {
    const headers = ['Serial', 'Key'];
    const mapping = { columns: [{ index: 1, target: 'key' }] };
    expect(secretColumns({ entity_type: 'asset', headers, mapping }).size).toBe(0);
    expect(secretColumns({ entity_type: 'license_seat', headers, mapping }).size).toBe(0);
  });

  it('masks the sample rows and the column examples, keeping empty cells empty', () => {
    const secrets = new Set([1]);
    expect(
      maskSamples(
        [
          ['Microsoft 365', 'DEMO-TEST-KEY', '25'],
          ['Slack Pro', '', '10'],
        ],
        secrets,
      ),
    ).toEqual([
      ['Microsoft 365', MASKED, '25'],
      ['Slack Pro', '', '10'],
    ]);
    const profile = [
      { index: 0, header: 'Product', samples: ['Microsoft 365'] },
      { index: 1, header: 'Product Key', samples: ['DEMO-TEST-KEY', 'DEMO-OTHER-KEY'] },
    ];
    expect(maskProfile(profile, secrets)).toEqual([
      { index: 0, header: 'Product', samples: ['Microsoft 365'] },
      { index: 1, header: 'Product Key', samples: [MASKED, MASKED] },
    ]);
    expect(maskSamples(null, secrets)).toBeNull();
    expect(maskProfile(profile, new Set())).toBe(profile);
  });
});
