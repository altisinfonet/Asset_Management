import { createHash } from 'node:crypto';
import { base64ToBase64Url, base64UrlFromBytes } from './base64url';
import { createPkcePair } from './pkce';

describe('base64url', () => {
  it('encodes like Node (url alphabet, no padding) for every tail length', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 31, 32, 33]) {
      const bytes = new Uint8Array(Array.from({ length }, (_, i) => (i * 97 + 251) & 255));
      expect(base64UrlFromBytes(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });

  it('turns standard base64 into base64url', () => {
    expect(base64ToBase64Url('ab+/cd==')).toBe('ab-_cd');
  });
});

describe('PKCE', () => {
  it('makes a 43-character verifier and its S256 challenge', async () => {
    const { verifier, challenge } = await createPkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('matches the RFC 7636 appendix B example transform', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const digest = createHash('sha256').update(verifier).digest('base64');
    expect(base64ToBase64Url(digest)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('never repeats a verifier', async () => {
    const a = await createPkcePair();
    const b = await createPkcePair();
    expect(a.verifier).not.toBe(b.verifier);
  });
});
