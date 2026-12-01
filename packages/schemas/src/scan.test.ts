import { describe, expect, it } from 'vitest';
import { extractScanCode, isScannable } from './scan.js';

describe('extractScanCode', () => {
  it('leaves a bare tag or label code alone (trimmed)', () => {
    expect(extractScanCode('  AT-00124 ')).toBe('AT-00124');
    expect(extractScanCode('LBL00124')).toBe('LBL00124');
    expect(extractScanCode('\tAB12CD34\n')).toBe('AB12CD34');
  });

  it('takes the last path segment of a label URL on any host', () => {
    expect(extractScanCode('https://assets.example.org/s/LBL00124')).toBe('LBL00124');
    expect(extractScanCode('http://localhost:3001/s/AB12CD34/')).toBe('AB12CD34');
    expect(extractScanCode('http://192.168.1.101:3001/s/AB12CD34')).toBe('AB12CD34');
    expect(extractScanCode('HTTPS://ASSETS.EXAMPLE.ORG/s/Ab12')).toBe('Ab12');
    expect(extractScanCode('https://host/s/a%20b')).toBe('a b');
  });

  it('ignores the query and the fragment', () => {
    expect(extractScanCode('https://host/s/AB12CD34?utm=x#top')).toBe('AB12CD34');
  });

  it('treats text that only looks like a URL as the code', () => {
    expect(extractScanCode('https://')).toBe('https://');
    expect(extractScanCode('https://host/')).toBe('https://host/');
  });

  it('keeps a URL with a broken escape as it was read', () => {
    expect(extractScanCode('https://host/s/%E0%A4%A')).toBe('https://host/s/%E0%A4%A');
  });

  it('does not treat other schemes as label URLs', () => {
    expect(extractScanCode('assettracker://setup?server=x')).toBe('assettracker://setup?server=x');
  });
});

describe('isScannable', () => {
  it('accepts 1-200 characters without line breaks', () => {
    expect(isScannable('A')).toBe(true);
    expect(isScannable('x'.repeat(200))).toBe(true);
    expect(isScannable('')).toBe(false);
    expect(isScannable('x'.repeat(201))).toBe(false);
    expect(isScannable('a\nb')).toBe(false);
    expect(isScannable('a\rb')).toBe(false);
  });
});
