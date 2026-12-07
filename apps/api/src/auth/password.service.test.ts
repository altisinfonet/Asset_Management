import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config/env.js';
import { BREACHED_PASSWORD_LIST } from './data/breached-passwords.js';
import { isRepetitivePassword, PasswordService } from './password.service.js';

/** A deterministic string of `n` characters with no pattern (a small LCG over letters, digits and signs). */
const noise = (n: number): string => {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789#%+=?@';
  let x = 12345;
  let out = '';
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out += alphabet[Math.floor((x / 2147483648) * alphabet.length)];
  }
  return out;
};
const EMOJI_12 = '😀🐙🌵🚲🎈🧭🍋🦊🎻🌋🧩🚀';

const config = (extra: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@localhost:5432/d',
    IDENTITY_DATABASE_URL: 'postgres://u:p@localhost:5432/d',
    ...extra,
  });
const fast = { ARGON2_MEMORY_KIB: '64', ARGON2_TIME_COST: '1' };

describe('password policy', () => {
  const svc = new PasswordService(config(fast));

  it('is documented: 12-128 characters, no composition rules, breached check', () => {
    expect(svc.policy()).toEqual({
      min_length: 12,
      max_length: 128,
      composition_rules: false,
      breached_check: { enabled: true, sources: ['local_list'] },
      rejection_codes: ['too-short', 'too-long', 'repetitive', 'breached'],
    });
  });

  it('counts Unicode code points after NFKC, not UTF-16 units', async () => {
    expect(await svc.validate('a'.repeat(11))).toBe('too-short');
    expect(await svc.validate('Zq9#kLm2!xPv')).toBeNull(); // exactly 12
    expect(await svc.validate(EMOJI_12)).toBeNull(); // 12 code points, 24 UTF-16 units
    expect(await svc.validate([...EMOJI_12].slice(1).join(''))).toBe('too-short');
    expect(await svc.validate(noise(128))).toBeNull(); // exactly 128
    expect(await svc.validate(noise(128) + 'y')).toBe('too-long');
    // NFKC: full-width characters fold to ASCII (12 wide chars = 12 chars either way, but they are compared folded).
    expect(await svc.validate('ｐａｓｓｗｏｒｄ１２３４')).toBe('breached');
  });

  it('has no composition rules: a long all-lowercase passphrase is fine', async () => {
    expect(await svc.validate('mildly unusual sentence about harbours')).toBeNull();
  });

  // AT-015 (ED-68 amendment 2026-12-07): short repeated patterns and plain sequences are refused
  const refused = [
    'Aa1!Aa1!Aa1!', // the tester's example: one 4-character block, three times
    'abcabcabcabc',
    'aaaaaaaaaaaa',
    'AbcAbcAbcAbcAbc',
    'x9x9x9x9x9x9x9',
    '😀😀😀😀😀😀😀😀😀😀😀😀',
    '123456789012', // digits in order, then again
    '0987654321098',
    'qwertyuiop12', // a keyboard row and two digits
    'asdfghjkl;123',
    'abcdefghijklmn',
    'zyxwvutsrqpo',
    'aaaabbbbcccc',
    'ABCDEFGH1234',
    'mnbvcxzlkjhg',
    'abc123def456ghi', // nothing but short runs
  ];
  const accepted = [
    'correct horse battery staple',
    'mildly unusual sentence about harbours',
    'Zq9#kLm2!xPv',
    'Tr0ub4dor&3xyz',
    'purple-monkey-dishwasher',
    'my cat sleeps on the radiator',
    'my abc and 123 are short runs', // short runs among other characters
    'Password1234xQ', // a word and digits: allowed here (the breached list catches the common ones)
    'Grüße aus Köln 2026',
    'пароль для склада',
    EMOJI_12,
  ];
  it.each(refused)('refuses the repeated or sequential %j', async (password) => {
    expect(isRepetitivePassword(password)).toBe(true);
    // a few of them are on the bundled breached list too, which answers first
    expect(['repetitive', 'breached']).toContain(await svc.validate(password));
  });
  it('answers `repetitive` for a pattern the breached list does not know', async () => {
    expect(svc.isBreachedLocally('aa1!aa1!aa1!')).toBe(false);
    expect(await svc.validate('Aa1!Aa1!Aa1!')).toBe('repetitive');
  });
  it.each(accepted)('accepts the passphrase %j', async (password) => {
    expect(isRepetitivePassword(password)).toBe(false);
    expect(await svc.validate(password)).toBeNull();
  });
  it('words the refusal plainly at /password', () => {
    expect(PasswordService.fieldError('repetitive')).toEqual({
      pointer: '/password',
      code: 'repetitive',
      message:
        'This password repeats a short pattern or a simple sequence. Use a longer passphrase.',
    });
  });

  it('rejects entries of the bundled list, case-insensitively', async () => {
    const entries = BREACHED_PASSWORD_LIST.split('\n');
    expect(entries.length).toBe(10_000);
    expect(entries.every((e) => [...e].length >= 12)).toBe(true);
    for (const entry of [entries[0]!, entries[5000]!, entries.at(-1)!]) {
      expect(await svc.validate(entry), entry).toBe('breached');
      expect(await svc.validate(entry.toUpperCase()), entry).toBe('breached');
    }
    expect(await svc.validate('1q2w3e4r5t6y')).toBe('breached');
  });

  it('hashes with argon2id and verifies; a wrong password or a garbage hash never verifies', async () => {
    const hash = await svc.hash('correct passphrase 42');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=64,t=1,p=1\$/);
    expect(await svc.verify(hash, 'correct passphrase 42')).toBe(true);
    expect(await svc.verify(hash, 'correct passphrase 43')).toBe(false);
    expect(await svc.verify('not-a-hash', 'x')).toBe(false);
    expect(await svc.verifyDummy('anything')).toBe(false);
    // NFKC normalisation: the composed and decomposed forms are the same password.
    const h2 = await svc.hash('café café café');
    expect(await svc.verify(h2, 'café café café')).toBe(true);
  });

  it('uses the documented production parameters by default (m=19456 KiB, t=2, p=1)', async () => {
    const defaults = new PasswordService(config());
    expect(await defaults.hash('production parameters check')).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/,
    );
  });
});

describe('online k-anonymity provider (optional)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is off by default and listed in the policy only when enabled', () => {
    expect(new PasswordService(config(fast)).policy().breached_check.sources).toEqual([
      'local_list',
    ]);
    expect(
      new PasswordService(config({ ...fast, BREACHED_PASSWORD_ONLINE: 'true' })).policy()
        .breached_check.sources,
    ).toEqual(['local_list', 'online_k_anonymity']);
  });

  it('sends only the 5-character SHA-1 prefix and matches the suffix; fails open on errors', async () => {
    const svc = new PasswordService(config({ ...fast, BREACHED_PASSWORD_ONLINE: 'true' }));
    // sha1("unlisted but pwned phrase") computed below to build the fake range response.
    const { createHash } = await import('node:crypto');
    const sha = createHash('sha1').update('unlisted but pwned phrase').digest('hex').toUpperCase();
    const fetchMock = vi.fn(
      async (_url: string) =>
        new Response(`0000000000000000000000000000000000A:2\r\n${sha.slice(5)}:41\r\n`, {
          status: 200,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await svc.validate('unlisted but pwned phrase')).toBe('breached');
    const called = String(fetchMock.mock.calls[0]![0]);
    expect(called.endsWith(`/${sha.slice(0, 5)}`)).toBe(true);
    expect(called).not.toContain(sha.slice(5));
    expect(await svc.validate('another long clean phrase')).toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    expect(await svc.validate('unlisted but pwned phrase')).toBeNull(); // fail open
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    expect(await svc.validate('unlisted but pwned phrase')).toBeNull();
  });
});
