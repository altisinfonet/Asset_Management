import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import type { FieldError } from '../platform/index.js';
import { BREACHED_PASSWORD_LIST } from './data/breached-passwords.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
/** `Algorithm.Argon2id` (a `const enum` in the package typings, so the literal is used). */
const ARGON2ID = 2;

export type PasswordViolation = 'too-short' | 'too-long' | 'repetitive' | 'breached';

/** NFKC-normalised, so the same visible password always hashes the same (policy: NFKC, no trimming). */
export const normalisePassword = (password: string): string => password.normalize('NFKC');

/** Keyboard rows a "sequence" may run along (forwards or backwards), besides the alphabet and the digits. */
const KEYBOARD_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** The step from `a` to `b` along a keyboard row (+1 / -1), or 0 when they are not neighbours on one. */
function keyboardStep(a: string, b: string): number {
  for (const row of KEYBOARD_ROWS) {
    const i = row.indexOf(a);
    const j = row.indexOf(b);
    if (i >= 0 && j >= 0 && Math.abs(i - j) === 1) return j - i;
  }
  return 0;
}

/**
 * AT-015 (ED-68 amendment 2026-12-07): a password made of one short block repeated (`Aa1!Aa1!Aa1!`, `abcabcabcabc`,
 * `aaaaaaaaaaaa`) or of a few plain runs (`123456789012`, `qwertyuiop12`, `abcdefghijkl`). NIST SP 800-63B lists
 * "repetitive or sequential characters" among what a blocklist should refuse; there are still no composition rules.
 *
 *  - repeated: the password (lower-cased, by code point) has a period p with at least three repetitions (length >= 3p);
 *  - sequential: split greedily into runs where each character repeats the previous one or steps by one, in one
 *    direction, through the code points (`abc`, `321`) or along a keyboard row (`qwe`, `lkj`, `890`); refused when
 *    there are at most a third as many runs as characters. A passphrase has nearly one run per character.
 */
export function isRepetitivePassword(password: string): boolean {
  const chars = [...normalisePassword(password).toLowerCase()];
  const n = chars.length;
  if (n === 0) return false;
  for (let p = 1; 3 * p <= n; p++) {
    let periodic = true;
    for (let i = p; i < n && periodic; i++) periodic = chars[i] === chars[i - p];
    if (periodic) return true;
  }
  const step = (a: string, b: string): Array<[kind: string, dir: number]> => {
    const out: Array<[string, number]> = [];
    if (a === b) out.push(['same', 0]);
    const d = b.codePointAt(0)! - a.codePointAt(0)!;
    if (d === 1 || d === -1) out.push(['code', d]);
    const k = keyboardStep(a, b);
    if (k !== 0) out.push(['keys', k]);
    return out;
  };
  let runs = 1;
  let current: Array<[string, number]> = [];
  for (let i = 1; i < n; i++) {
    const options = step(chars[i - 1]!, chars[i]!);
    const continuing =
      current.length === 0
        ? options
        : options.filter(([kind, dir]) => current.some(([k, d]) => k === kind && d === dir));
    if (continuing.length > 0) {
      current = continuing;
    } else {
      runs += 1;
      current = [];
    }
  }
  return runs * 3 <= n;
}

/**
 * Passwords (M1-AUTH-02): argon2id with OWASP-minimum parameters (m=19 MiB, t=2, p=1, configurable),
 * a length policy (12-128 code points, no composition rules), a refusal of short repeated patterns and plain
 * sequences ({@link isRepetitivePassword}, AT-015) and a breached-password check against the bundled list, plus an
 * optional online k-anonymity provider.
 */
@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);
  private local?: Set<string>;
  private dummyHash?: Promise<string>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private options() {
    return {
      algorithm: ARGON2ID,
      memoryCost: this.config.ARGON2_MEMORY_KIB,
      timeCost: this.config.ARGON2_TIME_COST,
      parallelism: this.config.ARGON2_PARALLELISM,
    } as const;
  }

  async hash(password: string): Promise<string> {
    return argon2Hash(normalisePassword(password), this.options());
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await argon2Verify(passwordHash, normalisePassword(password));
    } catch {
      return false; // a malformed stored hash never authenticates
    }
  }

  /**
   * Burns the same CPU as a real verification against a hash made with the CURRENT parameters, for
   * unknown accounts (timing parity). Always returns false.
   */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= argon2Hash('dummy-password-for-timing-parity', this.options());
    await argon2Verify(await this.dummyHash, normalisePassword(password)).catch(() => false);
    return false;
  }

  /** The documented policy (`GET /v1/auth/password-policy`). */
  policy() {
    const sources: Array<'local_list' | 'online_k_anonymity'> = ['local_list'];
    if (this.config.BREACHED_PASSWORD_ONLINE) sources.push('online_k_anonymity');
    return {
      min_length: PASSWORD_MIN_LENGTH,
      max_length: PASSWORD_MAX_LENGTH,
      composition_rules: false,
      breached_check: { enabled: true, sources },
      rejection_codes: ['too-short', 'too-long', 'repetitive', 'breached'] as PasswordViolation[],
    };
  }

  /** First violation of the policy, or null when the password is acceptable. */
  async validate(password: string): Promise<PasswordViolation | null> {
    const normalised = normalisePassword(password);
    const length = [...normalised].length;
    if (length < PASSWORD_MIN_LENGTH) return 'too-short';
    if (length > PASSWORD_MAX_LENGTH) return 'too-long';
    if (await this.isBreached(normalised)) return 'breached';
    if (isRepetitivePassword(normalised)) return 'repetitive';
    return null;
  }

  /** `errors[]` entries for a 422 (pointer `/password`). */
  static fieldError(violation: PasswordViolation): FieldError {
    const message = {
      'too-short': `The password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
      'too-long': `The password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
      repetitive:
        'This password repeats a short pattern or a simple sequence. Use a longer passphrase.',
      breached:
        'This password appears in a list of breached or commonly used passwords. Choose another.',
    }[violation];
    return { pointer: '/password', message, code: violation };
  }

  isBreachedLocally(normalisedPassword: string): boolean {
    this.local ??= new Set(BREACHED_PASSWORD_LIST.split('\n'));
    return this.local.has(normalisedPassword.toLowerCase());
  }

  private async isBreached(normalisedPassword: string): Promise<boolean> {
    if (this.isBreachedLocally(normalisedPassword)) return true;
    if (!this.config.BREACHED_PASSWORD_ONLINE) return false;
    return this.isBreachedOnline(normalisedPassword);
  }

  /**
   * Have I Been Pwned range API: only the first 5 hex characters of the SHA-1 leave the server. A
   * network failure never blocks a password change (fail open, logged).
   */
  private async isBreachedOnline(password: string): Promise<boolean> {
    const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const response = await fetch(`${this.config.BREACHED_PASSWORD_API_URL}/${prefix}`, {
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) return false;
      const body = await response.text();
      return body.split(/\r?\n/).some((line) => {
        const [candidate, count] = line.split(':');
        return candidate === suffix && Number(count) > 0;
      });
    } catch (err) {
      this.logger.warn(`online breached-password check unavailable: ${String(err)}`);
      return false;
    }
  }
}
