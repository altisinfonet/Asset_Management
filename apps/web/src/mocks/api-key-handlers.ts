import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { MOCK_API_KEY_IDS } from './fixtures';
import { problem, requireSession } from './http';
import { currentOrganisationKey } from './onboarding-handlers';
import { onMockReset } from './state';

/**
 * Mock of the API keys (M5-API-01, ED-75; openapi tag `Access`, `/v1/api-keys`). One set of keys per
 * organisation, kept in `localStorage` like the rest of the mock, seeded with:
 *
 *  - an active key used yesterday (Helpdesk sync), and one that expires in 5 days (Stock kiosk);
 *  - a revoked key;
 *  - a key of an administrator who has since been deactivated (`disabled`), and an active key whose
 *    owner lost one of its permissions (`missing_scopes`).
 *
 * The rules of the API: every scope a permission of the catalogue that the caller holds (`403`
 * otherwise), never `apikey:manage` (`422` at `/scopes/<n>`), `expires_at` in the future, the secret
 * (`<12 letters>.<43 characters>`) in the create answer only, which refuses an `Idempotency-Key`.
 * `apikey:manage` only. Mock-only.
 */
type S = components['schemas'];
type ApiKey = S['ApiKey'];

const PERMISSION = { permission: 'apikey:manage' } as const;
const MUTATION = { mutation: true, permission: 'apikey:manage' } as const;
const KEY = 'at-mock-api-keys';
const MAX_USABLE = 50;
const DAY = 24 * 60 * 60_000;

/** The permissions a key may hold (the API's catalogue without `apikey:manage`). */
const CATALOGUE = new Set([
  'accessory:checkout',
  'accessory:manage',
  'accessory:read',
  'asset:checkin',
  'asset:checkout',
  'asset:create',
  'asset:delete',
  'asset:label',
  'asset:read',
  'asset:transfer',
  'asset:update',
  'attachment:read',
  'attachment:write',
  'audit:read',
  'catalog:manage',
  'catalog:read',
  'company:read',
  'consumable:adjust',
  'consumable:manage',
  'consumable:read',
  'department:manage',
  'department:read',
  'export:run',
  'import:read',
  'import:run',
  'integration:manage',
  'license:manage',
  'license:read',
  'license:reveal',
  'loaner:checkout',
  'loaner:manage',
  'loaner:read',
  'location:manage',
  'location:read',
  'notification:manage',
  'organisation:manage',
  'person:manage',
  'person:read',
  'repair:manage',
  'repair:read',
  'report:read',
  'role:read',
  'search:read',
  'stocktake:manage',
  'stocktake:read',
  'user:manage',
  'user:read',
  'view:share',
  'webhook:manage',
]);

export { MOCK_API_KEY_IDS };

let memory: Record<string, ApiKey[]> | undefined;

function all(): Record<string, ApiKey[]> {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Record<string, ApiKey[]>) : {};
  } catch {
    memory = {};
  }
  return memory;
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(all()));
  } catch {
    // storage unavailable: memory only
  }
}

onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

const iso = (ms: number) => new Date(ms).toISOString();
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SECRET_CHARS = `${ALPHABET}_-`;

function random(length: number, chars: string): string {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => chars[b % chars.length]).join('');
}

let sequence = 0;
function newId(): string {
  sequence += 1;
  const tail = (Date.now().toString(16) + sequence.toString(16).padStart(4, '0')).slice(-12);
  return `0190a6b2-00f1-7000-9000-${tail.padStart(12, '0')}`;
}

interface Owner {
  id: string;
  display_name: string;
  email: string;
}

function seed(owner: Owner): ApiKey[] {
  const now = Date.now();
  const base = {
    missing_scopes: [] as string[],
    owner,
    created_by: owner.id,
    revoked_at: null,
    last_used_ip: null,
    last_used_at: null,
  };
  const former: Owner = {
    id: '0190a6b2-00f1-7000-8000-0000000000f0',
    display_name: 'Morgan Former',
    email: 'morgan.former@example.org',
  };
  return [
    {
      ...base,
      id: MOCK_API_KEY_IDS.helpdesk,
      name: 'Helpdesk sync',
      key_prefix: 'Hd7Qm2LpX9aB',
      scopes: ['asset:read', 'asset:checkout', 'asset:checkin', 'person:read', 'search:read'],
      status: 'active',
      expires_at: iso(now + 80 * DAY),
      last_used_at: iso(now - DAY),
      last_used_ip: '203.0.113.24',
      created_at: iso(now - 10 * DAY),
    },
    {
      ...base,
      id: MOCK_API_KEY_IDS.kiosk,
      name: 'Stock kiosk',
      key_prefix: 'Kx3Rt8VwN2cD',
      scopes: ['consumable:read', 'consumable:adjust'],
      status: 'active',
      expires_at: iso(now + 5 * DAY),
      last_used_at: iso(now - 2 * 60 * 60_000),
      last_used_ip: '198.51.100.7',
      created_at: iso(now - 85 * DAY),
    },
    {
      ...base,
      id: MOCK_API_KEY_IDS.limited,
      name: 'Nightly report export',
      key_prefix: 'Rp5Tz1QyM8eF',
      scopes: ['report:read', 'export:run', 'audit:read'],
      missing_scopes: ['audit:read'],
      status: 'active',
      expires_at: null,
      last_used_at: iso(now - 3 * DAY),
      last_used_ip: '192.0.2.41',
      created_at: iso(now - 40 * DAY),
    },
    {
      ...base,
      id: MOCK_API_KEY_IDS.disabled,
      name: 'Old inventory script',
      key_prefix: 'Ol9Wq4HsK6gJ',
      scopes: ['asset:read'],
      owner: former,
      created_by: former.id,
      status: 'disabled',
      expires_at: null,
      created_at: iso(now - 200 * DAY),
    },
    {
      ...base,
      id: MOCK_API_KEY_IDS.revoked,
      name: 'Test key',
      key_prefix: 'Ts2Bn7CvL0hK',
      scopes: ['asset:read'],
      status: 'revoked',
      expires_at: iso(now + 30 * DAY),
      revoked_at: iso(now - 20 * DAY),
      created_at: iso(now - 25 * DAY),
    },
  ];
}

function keysOf(owner: Owner): ApiKey[] {
  const key = currentOrganisationKey() ?? 'default';
  const records = all();
  if (!records[key]) {
    records[key] = seed(owner);
    save();
  }
  // a key past its expiry reads as expired, as on the API
  const now = Date.now();
  for (const k of records[key]!) {
    if (k.status !== 'revoked' && k.expires_at && Date.parse(k.expires_at) <= now) {
      k.status = 'expired';
    }
  }
  return records[key]!;
}

const notFound = () => problem(404, 'not-found', 'API key not found');

const json = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

function ownerOf(user: { id: string; display_name: string; email: string }): Owner {
  return { id: user.id, display_name: user.display_name, email: user.email };
}

export const apiKeyHandlers: HttpHandler[] = [
  http.get('/v1/api-keys', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const status = new URL(request.url).searchParams.get('status');
    const rows = [...keysOf(ownerOf(guard.user))]
      .filter((k) =>
        status === 'active'
          ? k.status === 'active' || k.status === 'disabled'
          : status
            ? k.status === status
            : true,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return HttpResponse.json({ data: rows, page: { next_cursor: null, has_more: false } });
  }),

  http.get('/v1/api-keys/:id', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const found = keysOf(ownerOf(guard.user)).find((k) => k.id === params.id);
    return found ? HttpResponse.json(found) : notFound();
  }),

  http.post('/v1/api-keys', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    if (request.headers.has('idempotency-key')) {
      return problem(400, 'idempotency-key-invalid', 'Idempotency-Key is not accepted here', {
        detail: 'The answer holds the key, so it is never stored for a replay.',
      });
    }
    const body = await json(request);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const scopes = Array.isArray(body.scopes) ? body.scopes.map(String) : [];
    const errors: Array<{ pointer: string; message: string; code: string }> = [];
    if (!name) errors.push({ pointer: '/name', message: 'Enter a name.', code: 'required' });
    if (scopes.length === 0) {
      errors.push({ pointer: '/scopes', message: 'Choose at least one.', code: 'required' });
    }
    scopes.forEach((s, i) => {
      if (s === 'apikey:manage') {
        errors.push({
          pointer: `/scopes/${i}`,
          message: `An API key cannot hold "${s}".`,
          code: 'not-allowed',
        });
      } else if (!CATALOGUE.has(s)) {
        errors.push({
          pointer: `/scopes/${i}`,
          message: `"${s}" is not a permission. List each permission (no wildcards).`,
          code: 'invalid',
        });
      }
    });
    const expires = typeof body.expires_at === 'string' ? Date.parse(body.expires_at) : null;
    if (expires !== null && !(expires > Date.now())) {
      errors.push({ pointer: '/expires_at', message: 'Must be in the future.', code: 'invalid' });
    }
    if (errors.length > 0) {
      return problem(422, 'validation', 'Validation failed', { errors });
    }
    const excess = scopes.filter((s) => !hasPermission(guard.user.permissions, s));
    if (excess.length > 0) {
      return problem(403, 'forbidden', 'Forbidden', {
        detail: `A key cannot exceed your own permissions (not held: ${excess.join(', ')}).`,
      });
    }
    const keys = keysOf(ownerOf(guard.user));
    if (keys.filter((k) => k.status === 'active' || k.status === 'disabled').length >= MAX_USABLE) {
      return problem(409, 'conflict', 'Too many API keys', {
        detail: `The organisation has ${MAX_USABLE} API keys in use already.`,
      });
    }
    const prefix = random(12, ALPHABET);
    const created: ApiKey = {
      id: newId(),
      name,
      key_prefix: prefix,
      scopes: [...new Set(scopes)].sort(),
      status: 'active',
      missing_scopes: [],
      owner: ownerOf(guard.user),
      expires_at: expires === null ? null : iso(expires),
      last_used_at: null,
      last_used_ip: null,
      revoked_at: null,
      created_at: iso(Date.now()),
      created_by: guard.user.id,
    };
    keys.push(created);
    save();
    return HttpResponse.json(
      { ...created, secret: `${prefix}.${random(43, SECRET_CHARS)}` },
      { status: 201, headers: { Location: `/v1/api-keys/${created.id}` } },
    );
  }),

  http.delete('/v1/api-keys/:id', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const found = keysOf(ownerOf(guard.user)).find((k) => k.id === params.id);
    if (!found) return notFound();
    if (found.status === 'revoked') {
      return problem(409, 'conflict', 'Already revoked', {
        detail: 'The API key is already revoked.',
      });
    }
    found.status = 'revoked';
    found.revoked_at = iso(Date.now());
    save();
    return new HttpResponse(null, { status: 204 });
  }),
];
