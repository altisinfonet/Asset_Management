import { describe, expect, it } from 'vitest';
import { covers, offeredFor, routingWarnings, type RoutingProvider } from './routing-warnings';

/** 0.8.2: every provider here accepts these currencies, so only the 0.7.x/0.8.0 rules speak. */
const ALL = { currencies: ['INR', 'USD', 'EUR'] };
const P: RoutingProvider[] = [
  { id: 'rzp', label: 'Razorpay India', status: 'enabled', settings: ALL },
  { id: 'cf', label: 'Cashfree', status: 'enabled', settings: ALL },
  { id: 'off', label: 'PayU (old)', status: 'disabled', settings: ALL },
];
const INR = ['INR'];
const rule = (
  provider_id: string,
  currency: string | null = null,
  country: string | null = null,
) => ({
  provider_id,
  currency,
  country,
});

describe('routing rule warnings (0.7.2)', () => {
  it('no rules, or rules that all work: nothing to say', () => {
    expect(routingWarnings([], P, INR)).toEqual({ rules: [], general: [] });
    expect(
      routingWarnings([rule('rzp', 'INR', 'IN'), rule('cf', 'INR'), rule('rzp')], P, INR),
    ).toEqual({ rules: [[], [], []], general: [] });
  });

  it('an earlier rule of the SAME provider with the same or a broader currency AND country makes a later one add nothing (0.8.0)', () => {
    expect(covers(rule('rzp'), rule('cf', 'INR', 'IN'))).toBe(true);
    expect(covers(rule('rzp', 'INR'), rule('cf', 'INR', 'IN'))).toBe(true);
    expect(covers(rule('rzp', 'INR', 'IN'), rule('cf', 'INR', 'IN'))).toBe(true);
    expect(covers(rule('rzp', null, 'IN'), rule('cf', 'INR', null))).toBe(false);
    expect(covers(rule('rzp', 'INR', 'IN'), rule('cf', 'INR'))).toBe(false);
    expect(covers(rule('rzp', 'USD'), rule('cf', 'INR'))).toBe(false);
    const w = routingWarnings(
      [
        rule('rzp', 'INR'),
        rule('cf', 'INR', 'IN'),
        rule('rzp', 'INR', 'IN'),
        rule('cf', null, 'IN'),
      ],
      P,
      INR,
    );
    expect(w.rules[0]).toEqual([]);
    // another provider below a broader rule: offered as a second choice, not hidden
    expect(w.rules[1]).toEqual([]);
    // Razorpay again for INR in IN: rule 1 already offers it there
    expect(w.rules[2]).toEqual([{ kind: 'redundant', by: 0 }]);
    // Cashfree for any currency in IN: broader than rule 2, adds USD checkouts there
    expect(w.rules[3]).toEqual([]);
    // an empty field is "any", like null
    expect(routingWarnings([rule('rzp', '', ''), rule('rzp', 'INR')], P, INR).rules[1]).toEqual([
      { kind: 'redundant', by: 0 },
    ]);
    expect(routingWarnings([rule('rzp', '', ''), rule('cf', 'INR')], P, INR).rules[1]).toEqual([]);
  });

  it('the providers offered to a checkout, in order, each once (the preview)', () => {
    const rules = [rule('cf', 'INR', 'IN'), rule('rzp', 'INR'), rule('cf'), rule('off', 'INR')];
    expect(offeredFor(rules, P, 'INR', 'IN').map((p) => p.id)).toEqual(['cf', 'rzp']);
    expect(offeredFor(rules, P, 'INR', 'NP').map((p) => p.id)).toEqual(['rzp', 'cf']);
    expect(offeredFor(rules, P, 'USD', 'US').map((p) => p.id)).toEqual(['cf']);
    expect(offeredFor([rule('rzp', 'USD')], P, 'INR', 'IN')).toEqual([]);
    // no rule at all: every enabled provider
    expect(offeredFor([], P, 'INR', 'IN').map((p) => p.id)).toEqual(['rzp', 'cf']);
  });

  it("a disabled provider's rule is skipped, and hides nothing below it", () => {
    const w = routingWarnings([rule('off'), rule('cf', 'INR', 'IN')], P, INR);
    expect(w.rules[0]).toEqual([{ kind: 'disabled', provider: 'PayU (old)' }]);
    expect(w.rules[1]).toEqual([]);
    // a provider no longer in the list counts as disabled
    expect(routingWarnings([rule('gone'), rule('cf')], P, INR).rules[0]).toEqual([
      { kind: 'disabled', provider: null },
    ]);
  });

  it('a currency without prices is never checked out in', () => {
    const w = routingWarnings([rule('rzp', 'USD'), rule('cf')], P, INR);
    expect(w.rules[0]).toEqual([{ kind: 'unpriced', currency: 'USD' }]);
    expect(w.general).toEqual([]);
  });

  it('rules that leave INR without an enabled provider: checkouts in INR would be refused', () => {
    expect(routingWarnings([rule('rzp', 'USD')], P, INR).general).toEqual([
      { kind: 'uncovered', currency: 'INR' },
    ]);
    expect(routingWarnings([rule('off', 'INR')], P, INR).general).toEqual([
      { kind: 'uncovered', currency: 'INR' },
    ]);
    // only for some countries: customers elsewhere cannot pay
    expect(
      routingWarnings(
        [rule('rzp', 'INR', 'IN'), rule('cf', null, 'NP'), rule('cf', 'INR', 'IN')],
        P,
        INR,
      ).general,
    ).toEqual([{ kind: 'partly_covered', currency: 'INR', countries: ['IN', 'NP'] }]);
    expect(routingWarnings([rule('rzp', 'INR', 'IN'), rule('cf', 'INR')], P, INR).general).toEqual(
      [],
    );
  });

  it('several warnings on one rule', () => {
    const w = routingWarnings([rule('rzp'), rule('off', 'EUR', 'DE')], P, INR);
    expect(w.rules[1]).toEqual([
      { kind: 'disabled', provider: 'PayU (old)' },
      { kind: 'unpriced', currency: 'EUR' },
    ]);
    // the same provider again for EUR in DE below its any-currency rule: adds nothing
    expect(routingWarnings([rule('off'), rule('off', 'EUR', 'DE')], P, INR).rules[1]).toEqual([
      { kind: 'disabled', provider: 'PayU (old)' },
      { kind: 'unpriced', currency: 'EUR' },
      { kind: 'redundant', by: 0 },
    ]);
  });
});

describe('Currencies accepted in the availability list (0.8.2)', () => {
  /** Without the setting: INR only, the API's default. */
  const P0: RoutingProvider[] = P.map(({ settings: _settings, ...p }) => p);
  const usd: RoutingProvider[] = [
    {
      id: 'rzp',
      label: 'Razorpay India',
      status: 'enabled',
      settings: { currencies: ['INR', 'USD'] },
    },
    { id: 'cf', label: 'Cashfree', status: 'enabled', settings: { currencies: ['INR'] } },
  ];

  it('a rule for a currency its provider does not accept offers nothing', () => {
    const w = routingWarnings([rule('cf', 'USD'), rule('rzp')], usd, ['INR', 'USD']);
    expect(w.rules[0]).toEqual([{ kind: 'not_accepted', provider: 'Cashfree', currency: 'USD' }]);
    expect(w.rules[1]).toEqual([]);
    expect(w.general).toEqual([]);
    // a provider without the setting accepts INR only (the API's default)
    expect(routingWarnings([rule('rzp', 'USD')], P0, ['INR', 'USD']).rules[0]).toEqual([
      { kind: 'not_accepted', provider: 'Razorpay India', currency: 'USD' },
    ]);
  });

  it('a priced currency no enabled provider accepts: no payment option for its payers', () => {
    expect(routingWarnings([], P0, ['INR', 'USD']).general).toEqual([
      { kind: 'no_provider', currency: 'USD' },
    ]);
    expect(routingWarnings([rule('rzp')], P0, ['INR', 'USD']).general).toEqual([
      { kind: 'no_provider', currency: 'USD' },
    ]);
    // Razorpay takes USD, but only Cashfree's rule matches it: uncovered
    expect(routingWarnings([rule('cf')], usd, ['INR', 'USD']).general).toEqual([
      { kind: 'uncovered', currency: 'USD' },
    ]);
  });

  it('the preview offers only the providers that accept the currency', () => {
    expect(offeredFor([], usd, 'USD', 'US').map((p) => p.id)).toEqual(['rzp']);
    expect(offeredFor([rule('cf'), rule('rzp')], usd, 'USD', 'US').map((p) => p.id)).toEqual([
      'rzp',
    ]);
    expect(offeredFor([rule('cf'), rule('rzp')], usd, 'INR', 'IN').map((p) => p.id)).toEqual([
      'cf',
      'rzp',
    ]);
  });
});
