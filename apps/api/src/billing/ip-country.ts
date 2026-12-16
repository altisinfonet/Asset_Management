import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { countryCode } from './location.js';

/**
 * The country of a client IP address, offline (0.8.3, the location evidence of a payment; ED-88 amendment).
 *
 * Source: **DB-IP "IP to Country Lite"** (db-ip.com/db/download/ip-to-country-lite), a free monthly CSV under the
 * Creative Commons Attribution 4.0 International licence; the attribution ("IP Geolocation by DB-IP") is in the
 * README's third-party notices. No licence key, no request to anybody at run time: the operator downloads the month's
 * file (`node scripts/ops/ip-country-update.mjs`) and sets `IP_COUNTRY_DB` to it (plain or `.gz`). Without the file
 * every address is "unknown" and the card country decides alone (as before 0.8.3).
 *
 * The CSV's rows are `first,last,country` (IPv4 or IPv6, inclusive), sorted, as DB-IP publishes them; `ZZ` (reserved)
 * is unknown. IPv4 is held in `Uint32Array`s and IPv6 in pairs of `BigUint64Array`s (about 25 MB for a whole file).
 */
export class IpCountryTable {
  private constructor(
    private readonly codes: string[],
    private readonly v4: { start: Uint32Array; end: Uint32Array; code: Uint16Array },
    private readonly v6: {
      startHi: BigUint64Array;
      startLo: BigUint64Array;
      endHi: BigUint64Array;
      endLo: BigUint64Array;
      code: Uint16Array;
    },
  ) {}

  static readonly EMPTY = IpCountryTable.fromCsv('');

  get size(): number {
    return this.v4.start.length + this.v6.startHi.length;
  }

  /** Parses DB-IP's CSV (also the `first,last,country` shape of other free databases). Bad lines are skipped. */
  static fromCsv(text: string): IpCountryTable {
    const codes: string[] = [];
    const index = new Map<string, number>();
    const codeOf = (c: string) => {
      let i = index.get(c);
      if (i === undefined) {
        i = codes.length;
        codes.push(c);
        index.set(c, i);
      }
      return i;
    };
    const v4: Array<[number, number, number]> = [];
    const v6: Array<[bigint, bigint, number]> = [];
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
      if (parts.length < 3) continue;
      const code = countryCode(parts[2]);
      if (!code || code === 'ZZ') continue;
      const kind = isIP(parts[0]!);
      if (kind === 4 && isIP(parts[1]!) === 4) {
        v4.push([ipv4ToNumber(parts[0]!), ipv4ToNumber(parts[1]!), codeOf(code)]);
      } else if (kind === 6 && isIP(parts[1]!) === 6) {
        v6.push([ipv6ToBigInt(parts[0]!), ipv6ToBigInt(parts[1]!), codeOf(code)]);
      }
    }
    v4.sort((a, b) => a[0] - b[0]);
    v6.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const MASK = (1n << 64n) - 1n;
    return new IpCountryTable(
      codes,
      {
        start: Uint32Array.from(v4.map((r) => r[0])),
        end: Uint32Array.from(v4.map((r) => r[1])),
        code: Uint16Array.from(v4.map((r) => r[2])),
      },
      {
        startHi: BigUint64Array.from(v6.map((r) => r[0] >> 64n)),
        startLo: BigUint64Array.from(v6.map((r) => r[0] & MASK)),
        endHi: BigUint64Array.from(v6.map((r) => r[1] >> 64n)),
        endLo: BigUint64Array.from(v6.map((r) => r[1] & MASK)),
        code: Uint16Array.from(v6.map((r) => r[2])),
      },
    );
  }

  /** The country (ISO alpha-2) of an address, or null (unknown, reserved, malformed). */
  lookup(address: string | null | undefined): string | null {
    if (!address) return null;
    let ip = address.trim();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) ip = mapped[1]!;
    const kind = isIP(ip);
    if (kind === 4) {
      const v = ipv4ToNumber(ip);
      const { start, end, code } = this.v4;
      let lo = 0;
      let hi = start.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (start[mid]! <= v) lo = mid + 1;
        else hi = mid - 1;
      }
      return hi >= 0 && v <= end[hi]! ? this.codes[code[hi]!]! : null;
    }
    if (kind === 6) {
      const v = ipv6ToBigInt(ip);
      const vHi = v >> 64n;
      const vLo = v & ((1n << 64n) - 1n);
      const { startHi, startLo, endHi, endLo, code } = this.v6;
      const le = (aHi: bigint, aLo: bigint, bHi: bigint, bLo: bigint) =>
        aHi < bHi || (aHi === bHi && aLo <= bLo);
      let lo = 0;
      let hi = startHi.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (le(startHi[mid]!, startLo[mid]!, vHi, vLo)) lo = mid + 1;
        else hi = mid - 1;
      }
      return hi >= 0 && le(vHi, vLo, endHi[hi]!, endLo[hi]!) ? this.codes[code[hi]!]! : null;
    }
    return null;
  }
}

function ipv4ToNumber(ip: string): number {
  return ip.split('.').reduce((acc, part) => acc * 256 + Number(part), 0);
}

function ipv6ToBigInt(ip: string): bigint {
  let s = ip.toLowerCase();
  // an embedded IPv4 tail (::ffff:1.2.3.4) as two groups
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = ipv4ToNumber(tail[1]!);
    s = s.slice(0, -tail[1]!.length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, rest] = s.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = rest !== undefined && rest !== '' ? rest.split(':') : [];
  const groups =
    rest === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g || '0', 16)), 0n);
}

/** The process's table, loaded once from `IP_COUNTRY_DB` when the module starts (empty without it). */
@Injectable()
export class IpCountryService implements OnModuleInit {
  private readonly logger = new Logger(IpCountryService.name);
  private table: IpCountryTable = IpCountryTable.EMPTY;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async onModuleInit(): Promise<void> {
    const path = this.config.IP_COUNTRY_DB;
    if (!path) return;
    try {
      const raw = await readFile(path);
      const text = (path.endsWith('.gz') ? await promisify(gunzip)(raw) : raw).toString('utf8');
      this.table = IpCountryTable.fromCsv(text);
      this.logger.log(`IP-to-country database loaded: ${this.table.size} ranges`);
    } catch (err) {
      // a missing or unreadable file never stops the API: the card country decides alone
      this.logger.error(
        `IP_COUNTRY_DB could not be read (${String(err)}): IP countries are unknown`,
      );
    }
  }

  /** The country of the client address, or null. */
  countryOf(ip: string | null | undefined): string | null {
    return this.table.lookup(ip);
  }
}
