/**
 * Shared by the live tests (src/integration): an in-memory key-value store, the demo owner's TOTP, a
 * `fetch` that answers like Expo's on a phone, and the web's own session API (cookie + CSRF) for what an
 * administrator or the user does in the browser (the Security page).
 */
import { createHmac } from 'node:crypto';
import type { KeyValueStore } from '../lib/storage';

export const PASSWORD = process.env.MOBILE_IT_PASSWORD ?? 'Demo-Passw0rd-2026';
export const OWNER_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) for the demo owner's published test secret. */
export function totp(base32: string, offsetSteps = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offsetSteps));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

/**
 * A Response-compatible object that is NOT an instance of the global `Response`, as Expo's fetch
 * answers on a phone. Plain Node fetch hides every `instanceof Response` assumption (the founder's first
 * phone test failed on one: "onResponse: must return new Response()").
 */
export class ForeignResponse {
  readonly #inner: Response;
  constructor(inner: Response) {
    this.#inner = inner;
  }
  get ok() {
    return this.#inner.ok;
  }
  get status() {
    return this.#inner.status;
  }
  get statusText() {
    return this.#inner.statusText;
  }
  get url() {
    return this.#inner.url;
  }
  get headers() {
    return this.#inner.headers;
  }
  get body() {
    return this.#inner.body;
  }
  get bodyUsed() {
    return this.#inner.bodyUsed;
  }
  json() {
    return this.#inner.json();
  }
  text() {
    return this.#inner.text();
  }
  blob() {
    return this.#inner.blob();
  }
  arrayBuffer() {
    return this.#inner.arrayBuffer();
  }
  clone() {
    return new ForeignResponse(this.#inner.clone());
  }
}

export function expoLikeFetch(inner: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    return new ForeignResponse(res) as unknown as Response;
  }) as typeof fetch;
}

export type FetchVariant = 'node' | 'expo-like';
export const FETCH_VARIANTS: FetchVariant[] = ['node', 'expo-like'];

export function fetchFor(variant: FetchVariant, inner: typeof fetch = fetch): typeof fetch {
  return variant === 'node' ? inner : expoLikeFetch(inner);
}

/** The web app's browser session (cookie + CSRF), as the Security page uses it. */
export async function webSignIn(server: string, email: string, password = PASSWORD) {
  const res = await fetch(`${server}/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json()) as { status: string; csrf_token?: string };
  if (body.status !== 'authenticated' || !body.csrf_token) {
    throw new Error(`web sign-in for ${email} answered ${res.status} ${JSON.stringify(body)}`);
  }
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const csrf = body.csrf_token;
  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${server}${path}`, {
      ...init,
      headers: { accept: 'application/json', cookie, 'x-csrf-token': csrf, ...init.headers },
    });
  return {
    /** A JSON GET in the browser session (what the web's pages read). */
    async get<T>(path: string): Promise<{ status: number; body: T }> {
      const res = await call(path);
      return { status: res.status, body: (await res.json()) as T };
    },
    /** A JSON POST in the browser session (what the web's forms send). */
    async post<T>(path: string, body: unknown): Promise<{ status: number; body: T }> {
      const res = await call(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as T };
    },
    async sessions(): Promise<
      Array<{
        id: string;
        created_at: string;
        client: string;
        device_name: string | null;
        device_platform: string | null;
      }>
    > {
      // Newest first.
      return ((await (await call('/v1/auth/sessions')).json()) as { data: never[] }).data;
    },
    async revoke(id: string): Promise<number> {
      return (await call(`/v1/auth/sessions/${id}`, { method: 'DELETE' })).status;
    },
    async signOut() {
      await call('/v1/auth/logout', { method: 'POST' });
    },
  };
}
