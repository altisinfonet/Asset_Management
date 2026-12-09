import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ApiError } from '@assettracker/api-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getApi } from '@/lib/api';
import { apiKeysApi } from '@/lib/api-keys/api';
import { snipeApi } from '@/lib/snipeit/api';
import { webhooksApi } from '@/lib/webhooks/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS, MOCK_SNIPE_TOKEN } from './fixtures';
import { NO_IDEMPOTENCY_KEY_ROUTES } from './no-idempotency-key';
import { server } from './server';
import { MOCK_WEBHOOK_IDS } from './webhook-handlers';

/**
 * The operations the API marks `@NoIdempotencyKey()` refuse the header (400 `idempotency-key-invalid`).
 * The typed client adds a key to every write outside `/v1/auth/`, so each web call to one of them must
 * take it off (`withoutIdempotencyKey`). Bug 1 of the M5 run of 2026-12-09: the Snipe-IT connection
 * test did not, and the mock accepted the header, so no web test saw it. Here: the mock's list matches
 * the API's controllers, the mock refuses the header on each, and every web call goes without it.
 */

const API_SRC = path.resolve(__dirname, '../../../api/src');

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return controllerFiles(full);
    return name.endsWith('.controller.ts') ? [full] : [];
  });
}

/** `POST /v1/<controller prefix>/<route>` of every handler marked `@NoIdempotencyKey()`. */
function apiNoKeyRoutes(): string[] {
  const routes: string[] = [];
  for (const file of controllerFiles(API_SRC)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('@NoIdempotencyKey()')) continue;
    let prefix = '';
    let pending: { method: string; route: string; noKey: boolean } | null = null;
    for (const line of text.split('\n')) {
      const controller = /^@Controller\((?:'([^']*)')?\)/.exec(line.trim());
      if (controller) prefix = controller[1] ?? '';
      const method = /^@(Post|Put|Patch|Delete)\((?:'([^']*)')?\)/.exec(line.trim());
      if (method)
        pending = { method: method[1]!.toUpperCase(), route: method[2] ?? '', noKey: false };
      if (pending && line.includes('@NoIdempotencyKey()')) pending.noKey = true;
      // the handler's own line ends its decorators
      if (pending && /^\s{2}(async\s+)?\w+\(/.test(line)) {
        if (pending.noKey) {
          const parts = ['v1', prefix, pending.route].filter(Boolean).join('/');
          routes.push(`${pending.method} /${parts}`);
        }
        pending = null;
      }
    }
  }
  return routes.filter((r) => !r.includes(' /v1/auth/')).sort();
}

/** The `idempotency-key` header of each request the mock server sees, by `METHOD path`. */
function recordKeys(): Map<string, string | null> {
  const seen = new Map<string, string | null>();
  server.events.on('request:start', ({ request }) => {
    seen.set(
      `${request.method} ${new URL(request.url).pathname}`,
      request.headers.get('idempotency-key'),
    );
  });
  return seen;
}

describe('operations without an Idempotency-Key', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));
  afterEach(() => server.events.removeAllListeners());

  it('the mock knows every no-key operation of the API (outside /v1/auth/)', () => {
    const api = apiNoKeyRoutes();
    expect(api.length).toBeGreaterThan(0);
    expect([...NO_IDEMPOTENCY_KEY_ROUTES].sort()).toEqual(api);
  });

  it('the mock refuses the header on each, like the API', async () => {
    for (const route of NO_IDEMPOTENCY_KEY_ROUTES) {
      const url = route.slice('POST '.length).replace(':id', MOCK_WEBHOOK_IDS.helpdesk);
      const res = await fetch(new URL(url, window.location.origin), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': 'csrf-test',
          'idempotency-key': 'key-not-allowed-1',
        },
        body: '{}',
      });
      expect(res.status, route).toBe(400);
      expect(((await res.json()) as { code: string }).code, route).toBe('idempotency-key-invalid');
    }
  });

  it('the typed client adds the key unless the call takes it off', async () => {
    let refused: unknown;
    try {
      await getApi().http.POST('/v1/integrations/snipeit/test', {
        body: { base_url: 'https://snipe.example.com', token: MOCK_SNIPE_TOKEN },
      });
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(400);
  });

  it('every web call to a no-key operation goes without the header', async () => {
    const seen = recordKeys();
    const tested = await snipeApi.test({
      base_url: 'https://snipe.example.com',
      token: MOCK_SNIPE_TOKEN,
    });
    expect(tested.ok).toBe(true);
    await apiKeysApi.create({ name: 'Inventory sync', scopes: ['asset:read'] });
    const hook = await webhooksApi.create({
      url: 'https://hooks.example.com/no-key',
      events: ['asset.created'],
    });
    await webhooksApi.rotateSecret(hook.id, 0);

    expect(seen.get('POST /v1/integrations/snipeit/test')).toBeNull();
    expect(seen.get('POST /v1/api-keys')).toBeNull();
    expect(seen.get('POST /v1/webhooks')).toBeNull();
    expect(seen.get(`POST /v1/webhooks/${hook.id}/rotate-secret`)).toBeNull();
    // and the other writes still carry one
    await webhooksApi.sendTest(hook.id);
    expect(seen.get(`POST /v1/webhooks/${hook.id}/test`)).toEqual(expect.any(String));
  });
});
