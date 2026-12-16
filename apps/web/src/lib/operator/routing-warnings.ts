/**
 * The operator's availability list (0.8.0, ED-88; the routing rules of 0.7.x), checked as it is edited: plain warnings
 * next to the rules that never block Save. Pure, for the unit tests (routing-warnings.test.ts). A new checkout OFFERS
 * the customer every enabled provider whose rule matches its currency and country, in the rules' order, each once;
 * the first is preselected (a disabled provider's rule is skipped, and 0.8.2 one whose provider does not accept the
 * currency); with rules but none matching, the checkout is refused; a currency without prices is never checked out in.
 */

/** A rule as the editor holds it: `null` (or empty) currency or country = any. */
export interface RoutingRuleDraft {
  provider_id: string;
  currency?: string | null;
  country?: string | null;
}

/** What the page knows of a provider (removed ones are not in the list). */
export interface RoutingProvider {
  id: string;
  label: string;
  status: 'enabled' | 'disabled';
  /** 0.8.2: its "Currencies accepted" (absent: INR only, the API's default). */
  settings?: { currencies?: readonly string[] | undefined } | undefined;
}

/** 0.8.2: whether a new checkout in `currency` may go through this provider (its "Currencies accepted"). */
export function accepts(provider: RoutingProvider | undefined, currency: string): boolean {
  return (provider?.settings?.currencies ?? ['INR']).includes(currency);
}

export type RuleWarning =
  /**
   * An earlier rule (`by`, 0-based) of the SAME provider matches every checkout this one would: the provider is
   * already offered there, so this rule adds nothing (0.8.0; another provider's earlier rule no longer hides it).
   */
  | { kind: 'redundant'; by: number }
  /** Its provider is disabled (or gone): skipped when routing. */
  | { kind: 'disabled'; provider: string | null }
  /** A currency without prices: no checkout is made in it. */
  | { kind: 'unpriced'; currency: string }
  /** 0.8.2: its provider does not accept the rule's currency ("Currencies accepted"): the rule offers nothing. */
  | { kind: 'not_accepted'; provider: string; currency: string };

export type RoutingWarning =
  /** No enabled rule takes this priced currency: its checkouts would be refused. */
  | { kind: 'uncovered'; currency: string }
  /** Only for some countries: customers elsewhere could not pay in it. */
  | { kind: 'partly_covered'; currency: string; countries: string[] }
  /** 0.8.2: no enabled provider accepts this priced currency at all: its payers have no payment option. */
  | { kind: 'no_provider'; currency: string };

export interface RoutingWarnings {
  /** One list per rule, in the rules' order. */
  rules: RuleWarning[][];
  /** About the rules as a whole. */
  general: RoutingWarning[];
}

const any = (v: string | null | undefined) => !v;

/** Whether `earlier` matches every checkout `later` matches (the same or a broader currency AND country). */
export function covers(earlier: RoutingRuleDraft, later: RoutingRuleDraft): boolean {
  const currency = any(earlier.currency) || earlier.currency === later.currency;
  const country = any(earlier.country) || earlier.country === later.country;
  return currency && country;
}

export function routingWarnings(
  rules: readonly RoutingRuleDraft[],
  providers: readonly RoutingProvider[],
  pricedCurrencies: readonly string[],
): RoutingWarnings {
  const byId = new Map(providers.map((p) => [p.id, p]));
  const enabled = (r: RoutingRuleDraft) => byId.get(r.provider_id)?.status === 'enabled';
  const priced = (r: RoutingRuleDraft) =>
    any(r.currency) || pricedCurrencies.includes(r.currency as string);
  const perRule = rules.map((rule, index) => {
    const out: RuleWarning[] = [];
    if (!enabled(rule))
      out.push({ kind: 'disabled', provider: byId.get(rule.provider_id)?.label ?? null });
    if (!priced(rule)) out.push({ kind: 'unpriced', currency: rule.currency as string });
    const provider = byId.get(rule.provider_id);
    // (a currency without prices is already "never used": nothing more to say about it)
    if (provider && rule.currency && priced(rule) && !accepts(provider, rule.currency))
      out.push({ kind: 'not_accepted', provider: provider.label, currency: rule.currency });
    const by = rules.findIndex(
      (earlier, i) =>
        i < index && earlier.provider_id === rule.provider_id && covers(earlier, rule),
    );
    if (by >= 0) out.push({ kind: 'redundant', by });
    return out;
  });
  const general: RoutingWarning[] = [];
  const anyEnabled = providers.some((p) => p.status === 'enabled');
  for (const currency of pricedCurrencies) {
    // 0.8.2: no enabled provider accepts it at all, whatever the rules
    if (anyEnabled && !providers.some((p) => p.status === 'enabled' && accepts(p, currency))) {
      general.push({ kind: 'no_provider', currency });
    }
  }
  if (rules.length > 0) {
    for (const currency of pricedCurrencies) {
      if (general.some((w) => w.kind === 'no_provider' && w.currency === currency)) continue;
      const taking = rules.filter(
        (r) =>
          enabled(r) &&
          (any(r.currency) || r.currency === currency) &&
          accepts(byId.get(r.provider_id), currency),
      );
      if (taking.length === 0) {
        general.push({ kind: 'uncovered', currency });
      } else if (taking.every((r) => !any(r.country))) {
        general.push({
          kind: 'partly_covered',
          currency,
          countries: [...new Set(taking.map((r) => r.country as string))].sort(),
        });
      }
    }
  }
  return { rules: perRule, general };
}

/**
 * The providers a checkout in `currency` from `country` is offered, in order (the first preselected), as the API
 * works it out (ED-88): every enabled provider of a matching rule, each once; no rule at all: every enabled provider.
 * Pure: the page's preview.
 */
export function offeredFor(
  rules: readonly RoutingRuleDraft[],
  providers: readonly RoutingProvider[],
  currency: string,
  country: string,
): RoutingProvider[] {
  // 0.8.2: only the providers that accept the currency
  const enabled = providers.filter((p) => p.status === 'enabled' && accepts(p, currency));
  if (rules.length === 0) return enabled;
  const out: RoutingProvider[] = [];
  for (const r of rules) {
    if (!any(r.currency) && r.currency !== currency) continue;
    if (!any(r.country) && r.country !== country) continue;
    const p = enabled.find((e) => e.id === r.provider_id);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}
