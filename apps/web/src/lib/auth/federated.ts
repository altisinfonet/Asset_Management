'use client';

import { useEffect, useState } from 'react';
import type { components } from '@assettracker/api-client';
import { getApi, withoutIdempotencyKey } from '@/lib/api';
import { setCsrfToken } from './http';
import type { LoginResponse, ReauthRequest } from './types';

type Schemas = components['schemas'];
export type FederatedProviderId = Schemas['FederatedProvider']['id'];
export type FederatedProvider = Schemas['FederatedProvider'];
export type FederatedIdentity = Schemas['FederatedIdentity'];
export type FederatedIntent = 'sign_in' | 'sign_up' | 'link';

/** The providers the web knows; the server says which of them are switched on. */
export const FEDERATED_PROVIDERS: readonly FederatedProviderId[] = ['google', 'microsoft'];

/** Brand names: never translated. */
export const PROVIDER_NAMES: Record<FederatedProviderId, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
};

export function isFederatedProviderId(value: string): value is FederatedProviderId {
  return (FEDERATED_PROVIDERS as readonly string[]).includes(value);
}

const http = () => getApi().http;

function signedIn(response: LoginResponse): LoginResponse {
  if (response.csrf_token) setCsrfToken(response.csrf_token);
  return response;
}

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98): the browser's part of the OpenID Connect flow. The API
 * keeps the secrets (the state, the nonce and the PKCE verifier ride in its sealed, HttpOnly flow cookie); the web only
 * sends the browser to the provider and, on the way back (`/auth/callback/<provider>/`), hands the provider's `code`
 * and `state` to the API. No provider token ever reaches the web.
 */
export const federatedApi = {
  async providers(signal?: AbortSignal): Promise<FederatedProvider[]> {
    const { data } = await http().GET('/v1/auth/federated/providers', { signal });
    return (data as { data: FederatedProvider[] }).data;
  },

  async start(
    provider: FederatedProviderId,
    intent: 'sign_in' | 'sign_up',
    tenantSlug?: string,
  ): Promise<string> {
    const { data } = await http().POST('/v1/auth/federated/{provider}/start', {
      params: { path: { provider } },
      body: { intent, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) },
    });
    return (data as { authorization_url: string }).authorization_url;
  },

  async callback(
    provider: FederatedProviderId,
    code: string,
    state: string,
  ): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/auth/federated/callback', {
      body: { provider, code, state },
    });
    return signedIn(data as LoginResponse);
  },

  async continueWith(ticket: string, tenantSlug: string): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/auth/federated/continue', {
      body: { ticket, tenant_slug: tenantSlug },
    });
    return signedIn(data as LoginResponse);
  },

  /** The sign-up form after the provider (name, password, Terms): answers the "Create your organisation" step. */
  async signUp(body: {
    ticket: string;
    display_name: string;
    password: string;
    accept_terms: true;
  }): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/signup/federated', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as LoginResponse;
  },

  // ---- Account > Security

  async list(signal?: AbortSignal): Promise<FederatedIdentity[]> {
    const { data } = await http().GET('/v1/auth/federated-identities', { signal });
    return (data as { data: FederatedIdentity[] }).data;
  },

  /** Re-authenticates (password or authenticator code) and answers the provider's URL. */
  async startLink(provider: FederatedProviderId, reauth: ReauthRequest): Promise<string> {
    const { data } = await http().POST('/v1/auth/federated-identities/{provider}/start', {
      params: { path: { provider } },
      body: reauth,
    });
    return (data as { authorization_url: string }).authorization_url;
  },

  async link(provider: FederatedProviderId, code: string, state: string): Promise<void> {
    await http().POST('/v1/auth/federated-identities/{provider}', {
      params: { path: { provider } },
      body: { code, state },
    });
  },

  async unlink(provider: FederatedProviderId): Promise<void> {
    await http().DELETE('/v1/auth/federated-identities/{provider}', {
      params: { path: { provider } },
    });
  },
};

// ---- the flow across the provider's pages (this tab only)

const FLOW_KEY = 'at.federated-flow';

export interface FederatedFlow {
  provider: FederatedProviderId;
  intent: FederatedIntent;
  /** Where to go after signing in (already checked by `safeNext`). */
  next?: string;
}

/** Kept in this tab's sessionStorage while the person is at the provider (not a secret: the API holds those). */
export function rememberFlow(flow: FederatedFlow): void {
  try {
    window.sessionStorage.setItem(FLOW_KEY, JSON.stringify(flow));
  } catch {
    // storage blocked: the callback falls back to signing in
  }
}

/** The flow this tab started, read once (a reload of the callback page cannot repeat it). */
export function takeFlow(): FederatedFlow | null {
  try {
    const raw = window.sessionStorage.getItem(FLOW_KEY);
    window.sessionStorage.removeItem(FLOW_KEY);
    if (!raw) return null;
    const flow = JSON.parse(raw) as Partial<FederatedFlow>;
    if (!flow.provider || !isFederatedProviderId(flow.provider)) return null;
    const intent: FederatedIntent =
      flow.intent === 'link' || flow.intent === 'sign_up' ? flow.intent : 'sign_in';
    return {
      provider: flow.provider,
      intent,
      ...(typeof flow.next === 'string' ? { next: flow.next } : {}),
    };
  } catch {
    return null;
  }
}

/** Sends the browser to the provider (a full-page navigation, as OpenID Connect requires). */
export function goToProvider(url: string): void {
  window.location.assign(url);
}

/** The providers this server offers; empty while loading, when none is switched on, or when the call fails. */
export function useFederatedProviders(): FederatedProvider[] {
  const [providers, setProviders] = useState<FederatedProvider[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    federatedApi
      .providers(controller.signal)
      .then((list) => setProviders(list.filter((p) => isFederatedProviderId(p.id))))
      .catch(() => {
        // unreachable or aborted: no buttons, the password form still works
      });
    return () => controller.abort();
  }, []);
  return providers;
}
