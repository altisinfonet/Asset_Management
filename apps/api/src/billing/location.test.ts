import { describe, expect, it } from 'vitest';
import { IpCountryTable } from './ip-country.js';
import {
  cardInIndia,
  countryCode,
  decideLocation,
  type LocationEvidence,
  storedEvidence,
} from './location.js';

/** The card evidence a provider can give. */
const CARDS = {
  indian: { international: false },
  indianNamed: { international: null, country: 'IN' },
  indianAlpha3: { international: null, country: 'IND' },
  upi: { international: null, upi: true },
  foreign: { international: true },
  foreignNamed: { international: null, country: 'US' },
  unknown: { international: null },
} as const;

const ev = (
  currency: string,
  card: LocationEvidence['card'],
  billingCountry: string | null,
  ipCountry: string | null = null,
): LocationEvidence => ({ currency, card, billingCountry, ipCountry });

describe('decideLocation (0.8.3, ED-88 amendment): the decision table', () => {
  // [currency, card, billing, ip] -> [location, basis, refusal, mismatch]
  const table: Array<
    [
      string,
      keyof typeof CARDS,
      string | null,
      string | null,
      'india' | 'abroad',
      string,
      string | null,
      boolean,
    ]
  > = [
    // (a) the card or UPI is Indian: India. INR: GST as always; another currency: refused
    ['INR', 'indian', 'IN', 'IN', 'india', 'card_india', null, false],
    ['INR', 'indian', 'US', 'US', 'india', 'card_india', null, true],
    ['INR', 'indian', null, null, 'india', 'card_india', null, false],
    ['INR', 'indianNamed', 'IN', null, 'india', 'card_india', null, false],
    ['INR', 'upi', 'IN', null, 'india', 'card_india', null, false],
    ['INR', 'upi', 'GB', 'GB', 'india', 'card_india', null, true],
    ['USD', 'indian', 'US', 'US', 'india', 'card_india', 'card_issued_in_india', true],
    ['USD', 'indian', 'US', null, 'india', 'card_india', 'card_issued_in_india', true],
    ['USD', 'indianNamed', 'US', 'US', 'india', 'card_india', 'card_issued_in_india', true],
    ['EUR', 'indianAlpha3', 'DE', 'IN', 'india', 'card_india', 'card_issued_in_india', true],
    ['USD', 'upi', 'US', null, 'india', 'card_india', 'card_issued_in_india', true],
    // (b) the card is foreign: an export, whatever the IP says
    ['USD', 'foreign', 'US', 'US', 'abroad', 'card_abroad', null, false],
    ['USD', 'foreign', 'US', 'IN', 'abroad', 'card_abroad', null, false],
    ['USD', 'foreignNamed', 'US', null, 'abroad', 'card_abroad', null, false],
    ['INR', 'foreign', 'US', null, 'abroad', 'card_abroad', null, false],
    ['INR', 'foreign', 'IN', 'IN', 'abroad', 'card_abroad', null, true],
    ['INR', 'foreignNamed', null, null, 'abroad', 'card_abroad', null, false],
    // (c) no card country. INR: India as before (the disagreement of billing and IP is still noted)
    ['INR', 'unknown', 'IN', 'IN', 'india', 'inr_unreported', null, false],
    ['INR', 'unknown', 'US', 'US', 'india', 'inr_unreported', null, false],
    ['INR', 'unknown', 'US', 'IN', 'india', 'inr_unreported', null, true],
    ['INR', 'unknown', null, null, 'india', 'inr_unreported', null, false],
    // (c) another currency: the billing and IP countries; India when either says so (conservative), refused
    ['USD', 'unknown', 'US', 'US', 'abroad', 'billing_and_ip', null, false],
    ['USD', 'unknown', 'US', null, 'abroad', 'billing_and_ip', null, false],
    ['USD', 'unknown', 'US', 'GB', 'abroad', 'billing_and_ip', null, false],
    ['USD', 'unknown', null, null, 'abroad', 'billing_and_ip', null, false],
    ['USD', 'unknown', 'US', 'IN', 'india', 'billing_or_ip_india', 'located_in_india', true],
    ['USD', 'unknown', 'IN', 'US', 'india', 'billing_or_ip_india', 'located_in_india', true],
    ['USD', 'unknown', 'IN', null, 'india', 'billing_or_ip_india', 'located_in_india', true],
    ['USD', 'unknown', null, 'IN', 'india', 'billing_or_ip_india', 'located_in_india', true],
  ];

  it.each(table)(
    '%s, card %s, billing %s, IP %s: %s (%s), refusal %s, mismatch %s',
    (currency, card, billing, ip, location, basis, refusal, mismatch) => {
      const d = decideLocation(ev(currency, CARDS[card], billing, ip));
      expect({
        location: d.location,
        basis: d.basis,
        refusal: d.refusal,
        mismatch: d.mismatch,
      }).toEqual({ location, basis, refusal, mismatch });
    },
  );

  it('every combination of currency, card, billing and IP decides, and only a non-INR payment is refused', () => {
    for (const currency of ['INR', 'USD']) {
      for (const card of Object.keys(CARDS) as Array<keyof typeof CARDS>) {
        for (const billing of ['IN', 'US', null]) {
          for (const ip of ['IN', 'US', null]) {
            const d = decideLocation(ev(currency, CARDS[card], billing, ip));
            if (currency === 'INR') expect(d.refusal).toBeNull();
            if (d.refusal) {
              expect(d.location).toBe('india');
              expect(d.mismatch).toBe(true);
            }
            // a foreign card is never refused; an Indian card in another currency always is
            if (cardInIndia(CARDS[card]) === false) expect(d.refusal).toBeNull();
            if (cardInIndia(CARDS[card]) === true && currency !== 'INR') {
              expect(d.refusal).toBe('card_issued_in_india');
            }
          }
        }
      }
    }
  });

  it('records the card country: named, IN for an Indian card or UPI, null for an unnamed foreign card', () => {
    expect(decideLocation(ev('INR', CARDS.indian, 'IN')).cardCountry).toBe('IN');
    expect(decideLocation(ev('INR', CARDS.upi, 'IN')).cardCountry).toBe('IN');
    expect(decideLocation(ev('USD', CARDS.foreignNamed, 'US')).cardCountry).toBe('US');
    expect(decideLocation(ev('USD', CARDS.foreign, 'US')).cardCountry).toBeNull();
    expect(decideLocation(ev('USD', CARDS.unknown, 'US')).cardCountry).toBeNull();
  });

  it('a named country wins over the international flag; UPI is always Indian', () => {
    expect(cardInIndia({ international: true, country: 'IN' })).toBe(true);
    expect(cardInIndia({ international: false, country: 'GB' })).toBe(false);
    expect(cardInIndia({ international: true, upi: true })).toBe(true);
    expect(cardInIndia({ international: null })).toBeNull();
  });

  it('country codes: alpha-2 upper case, India alpha-3, else null', () => {
    expect(countryCode('in')).toBe('IN');
    expect(countryCode('IND')).toBe('IN');
    expect(countryCode('USA')).toBeNull();
    expect(countryCode('')).toBeNull();
    expect(countryCode(null)).toBeNull();
  });

  it('the stored evidence (invoice, payment) keeps every piece and the decision', () => {
    const e = ev('USD', CARDS.foreign, 'us', 'GB');
    expect(storedEvidence(e, decideLocation(e))).toEqual({
      billing_country: 'US',
      ip_country: 'GB',
      card_country: null,
      card_international: true,
      location: 'abroad',
      basis: 'card_abroad',
      mismatch: false,
    });
  });
});

describe('IpCountryTable (DB-IP Lite CSV)', () => {
  // documentation ranges only (RFC 5737, RFC 3849): never a real customer's address
  const table = IpCountryTable.fromCsv(
    [
      '192.0.2.0,192.0.2.255,US',
      '198.51.100.0,198.51.100.255,IN',
      '"203.0.113.0","203.0.113.127","GB"',
      '203.0.113.128,203.0.113.255,ZZ',
      '2001:db8::,2001:db8:0:ffff:ffff:ffff:ffff:ffff,IN',
      '2001:db8:1::,2001:db8:1:ffff:ffff:ffff:ffff:ffff,DE',
      'not,a,line',
      '',
    ].join('\n'),
  );

  it('finds the country of an IPv4 address (inclusive ranges); reserved (ZZ) and unlisted are unknown', () => {
    expect(table.lookup('192.0.2.0')).toBe('US');
    expect(table.lookup('192.0.2.255')).toBe('US');
    expect(table.lookup('198.51.100.7')).toBe('IN');
    expect(table.lookup('203.0.113.5')).toBe('GB');
    expect(table.lookup('203.0.113.200')).toBeNull();
    expect(table.lookup('10.1.2.3')).toBeNull();
    expect(table.lookup('0.0.0.0')).toBeNull();
  });

  it('finds IPv6 and IPv4-mapped addresses', () => {
    expect(table.lookup('2001:db8::1')).toBe('IN');
    expect(table.lookup('2001:db8:0:ffff::')).toBe('IN');
    expect(table.lookup('2001:db8:1:2::3')).toBe('DE');
    expect(table.lookup('2001:db8:2::1')).toBeNull();
    expect(table.lookup('::ffff:198.51.100.9')).toBe('IN');
    expect(table.lookup('::1')).toBeNull();
  });

  it('answers null for nothing or garbage, and an empty table knows nothing', () => {
    expect(table.lookup(null)).toBeNull();
    expect(table.lookup('')).toBeNull();
    expect(table.lookup('not-an-ip')).toBeNull();
    expect(table.size).toBe(5);
    expect(IpCountryTable.EMPTY.lookup('198.51.100.7')).toBeNull();
  });
});
