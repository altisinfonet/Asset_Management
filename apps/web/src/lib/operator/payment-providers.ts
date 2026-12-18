import type { components } from '@assettracker/api-client';
import { ApiError } from '@assettracker/api-client';
import { operatorHttp } from './api';

/**
 * The operator console's Payment providers page (ED-85): the provider accounts that only receive payments
 * (Razorpay now; Stripe, Cashfree and PayU later), their keys (the secrets are never answered: only their last 4
 * characters), the connection test, enable and disable, and the routing rules that pick the provider of a new
 * checkout. Keys need the operator's authenticator code again.
 */
type S = components['schemas'];
export type PaymentProvider = S['PaymentProvider'];
export type PaymentProviderList = S['PaymentProviderList'];
export type PaymentProviderKind = PaymentProvider['kind'];
export type PaymentProviderKindInfo = PaymentProviderList['kinds'][number];
export type PaymentProviderCreate = S['PaymentProviderCreate'];
export type PaymentProviderUpdate = S['PaymentProviderUpdate'];
export type PaymentMethodRestriction = PaymentProvider['settings']['method'];
export type PaymentRouting = S['PaymentRouting'];
export type PaymentRoutingRule = S['PaymentRoutingRule'];
export type PaymentRoutingUpdate = S['PaymentRoutingUpdate'];
export type PaymentRoutingRuleInput = PaymentRoutingUpdate['rules'][number];

/** What still uses a provider when its removal is refused (`409 provider-in-use`). */
export interface ProviderInUse {
  subscriptions: number;
  mandates: number;
  pending_payments: number;
}

/** The counts of a `409 provider-in-use`, or null for any other error. */
export function providerInUseOf(err: unknown): ProviderInUse | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== 'provider-in-use')
    return null;
  const body = (err.body ?? {}) as Record<string, unknown>;
  const usage = (
    typeof body.usage === 'object' && body.usage !== null ? body.usage : body
  ) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    subscriptions: n(usage.subscriptions),
    mandates: n(usage.mandates),
    pending_payments: n(usage.pending_payments),
  };
}

export const paymentProvidersApi = {
  async list(signal?: AbortSignal): Promise<PaymentProviderList> {
    const { data } = await operatorHttp().GET('/v1/operator/payment-providers', { signal });
    return data as PaymentProviderList;
  },

  /** Adds a provider (disabled until it is tested and enabled); needs the authenticator code. */
  async add(body: PaymentProviderCreate): Promise<PaymentProvider> {
    const { data } = await operatorHttp().POST('/v1/operator/payment-providers', { body });
    return data as PaymentProvider;
  },

  /** The label or settings; new keys need the authenticator code (`code`). */
  async update(id: string, body: PaymentProviderUpdate): Promise<PaymentProvider> {
    const { data } = await operatorHttp().PATCH('/v1/operator/payment-providers/{id}', {
      params: { path: { id } },
      body,
    });
    return data as PaymentProvider;
  },

  /** Removes a provider nothing uses; `409 provider-in-use` otherwise (see {@link providerInUseOf}). */
  async remove(id: string): Promise<void> {
    await operatorHttp().DELETE('/v1/operator/payment-providers/{id}', {
      params: { path: { id } },
    });
  },

  async test(id: string): Promise<PaymentProvider> {
    const { data } = await operatorHttp().POST('/v1/operator/payment-providers/{id}/test', {
      params: { path: { id } },
    });
    return data as PaymentProvider;
  },

  /** Only after a passing connection test (`409` otherwise). */
  async enable(id: string): Promise<PaymentProvider> {
    const { data } = await operatorHttp().POST('/v1/operator/payment-providers/{id}/enable', {
      params: { path: { id } },
    });
    return data as PaymentProvider;
  },

  async disable(id: string): Promise<PaymentProvider> {
    const { data } = await operatorHttp().POST('/v1/operator/payment-providers/{id}/disable', {
      params: { path: { id } },
    });
    return data as PaymentProvider;
  },

  async routing(signal?: AbortSignal): Promise<PaymentRouting> {
    const { data } = await operatorHttp().GET('/v1/operator/payment-routing', { signal });
    return data as PaymentRouting;
  },

  /** Replaces the routing rules, in the order given. */
  async setRouting(rules: PaymentRoutingRuleInput[]): Promise<PaymentRouting> {
    const { data } = await operatorHttp().PUT('/v1/operator/payment-routing', {
      body: { rules },
    });
    return data as PaymentRouting;
  },
};

/**
 * 0.8.6 (B.127): the accounts already added of a provider kind, for Add provider's "Already added" note (adding a
 * kind again creates a second account next to the first: test and live side by side, a move to a new account, two
 * companies). Pure, in the list's order; removed accounts are not in the list.
 */
export function accountsOfKind(
  providers: readonly Pick<PaymentProvider, 'kind' | 'label' | 'mode' | 'status'>[],
  kind: PaymentProviderKind,
): Array<Pick<PaymentProvider, 'label' | 'mode' | 'status'>> {
  return providers
    .filter((p) => p.kind === kind)
    .map(({ label, mode, status }) => ({ label, mode, status }));
}
