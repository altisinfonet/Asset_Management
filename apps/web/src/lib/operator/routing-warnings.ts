/**
 * The operator's routing rules, checked as they are edited (0.7.2, ED-85 phase 2): plain warnings next to the rules
 * that never block Save. Pure, for the unit tests (routing-warnings.test.ts). The API routes a new checkout through
 * the FIRST rule whose currency and country match and whose provider is enabled (a disabled provider's rule is
 * skipped); with rules but none matching, the checkout is refused; a currency without prices is never checked out in.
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
}

export type RuleWarning =
  /** An earlier rule (`by`, 0-based) with an enabled provider matches every checkout this one would: never used. */
  | { kind: 'unreachable'; by: number }
  /** Its provider is disabled (or gone): skipped when routing. */
  | { kind: 'disabled'; provider: string | null }
  /** A currency without prices: no checkout is made in it. */
  | { kind: 'unpriced'; currency: string };

export type RoutingWarning =
  /** No enabled rule takes this priced currency: its checkouts would be refused. */
  | { kind: 'uncovered'; currency: string }
  /** Only for some countries: customers elsewhere could not pay in it. */
  | { kind: 'partly_covered'; currency: string; countries: string[] };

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
    const by = rules.findIndex(
      (earlier, i) => i < index && enabled(earlier) && covers(earlier, rule),
    );
    if (by >= 0) out.push({ kind: 'unreachable', by });
    return out;
  });
  const general: RoutingWarning[] = [];
  if (rules.length > 0) {
    for (const currency of pricedCurrencies) {
      const taking = rules.filter(
        (r) => enabled(r) && (any(r.currency) || r.currency === currency),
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
