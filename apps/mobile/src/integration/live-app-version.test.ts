/**
 * The minimum app version (M3-QA-03, ED-56) against a live API: the app sends `X-App-Version` on every
 * request and hears `X-App-Min-Version`; an app older than the server's minimum (`MOBILE_MIN_APP_VERSION`,
 * 0.3.1 by default, so an app "0.3.0" here; any stack whose minimum is raised above the app behaves the
 * same) is refused with `426 app-update-required` before anything is done, its retry queue keeps the
 * action (same key, same body) and sends it exactly once after the "update".
 * `MOBILE_IT_SERVER=http://localhost:<port> pnpm --filter @assettracker/mobile test:live`, both fetch
 * variants (Node's, and one answering like Expo's fetch on a phone).
 */
import { createTypedClient, type TypedClient } from '@assettracker/api-client';
import { AppVersionGate } from '../lib/app-version';
import { AuthClient, UpdateRequiredError, signInMessage } from '../lib/auth-client';
import type { DraftAction } from '../lib/outbox';
import { createPkcePair } from '../lib/pkce';
import { checkServer } from '../lib/server';
import { TokenStore } from '../lib/storage';
import { FETCH_VARIANTS, fetchFor, memoryStore, PASSWORD } from './live-helpers';
import { queueFile, queueFor, signIn } from './live-kit';

const SERVER = process.env.MOBILE_IT_SERVER;
const live = SERVER ? describe : describe.skip;
const run = Date.now().toString(36);

jest.setTimeout(240_000);

/** A version below every server's minimum (the default minimum is 0.3.1). */
const OLD = '0.3.0';
const CURRENT = '0.3.6';

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data } = await (
    api.POST as unknown as (p: string, i: { body: unknown }) => Promise<{ data: T }>
  )(path, { body });
  return data;
}

live.each(FETCH_VARIANTS)(`minimum app version against a live API, %s fetch`, (variant) => {
  let admin: Awaited<ReturnType<typeof signIn>>;
  let room: { id: string };
  let category: string;
  let person: string;

  beforeAll(async () => {
    admin = await signIn('admin@acme.example', variant, SERVER!);
    room = await post(admin.api, '/v1/locations', {
      name: `AppVer Room ${variant} ${run}`,
      kind: 'site',
    });
    category = (await admin.api.GET('/v1/models', { params: { query: { limit: 1 } } })).data!
      .data[0]!.category_id;
    person = (
      await admin.api.GET('/v1/people', {
        params: { query: { limit: 1, status: ['active'] } as never },
      })
    ).data!.data[0]!.id;
  }, 240_000);
  afterAll(async () => {
    await admin?.auth.signOut();
  });

  /** A phone app of `version` over the shared tokens (the same phone before and after its update). */
  function phone(
    version: string,
    tokens: TokenStore,
    url: string,
    clientId: string,
    redirect: string,
  ) {
    const gate = new AppVersionGate(version);
    const auth = new AuthClient({
      server: { url, clientId, redirectUri: redirect },
      tokens,
      device: { id: `it-appver-${variant}-${run}`, name: `AppVer ${variant}`, platform: 'android' },
      createPkce: createPkcePair,
      fetch: fetchFor(variant),
      versionGate: gate,
    });
    const api = createTypedClient({ baseUrl: url, fetch: auth.authorizedFetch });
    return { gate, auth, api };
  }

  it('the Connect check names the version the server needs; the capabilities carry the latest', async () => {
    const old = await checkServer(SERVER!, {
      allowHttp: true,
      appVersion: OLD,
      fetch: fetchFor(variant),
    });
    expect(old).toMatchObject({ ok: false, reason: 'app-too-old', minAppVersion: '0.3.1' });
    const ok = await checkServer(SERVER!, {
      allowHttp: true,
      appVersion: CURRENT,
      fetch: fetchFor(variant),
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.capabilities.mobile).toHaveProperty('latest_app_version');
  });

  it('refuses an old app, keeps its queued check-out and sends it exactly once after the update', async () => {
    const check = await checkServer(SERVER!, {
      allowHttp: true,
      appVersion: CURRENT,
      fetch: fetchFor(variant),
    });
    if (!check.ok) throw new Error(check.reason);
    const { url } = check;
    const clientId = check.capabilities.mobile.client_id;
    const redirect = check.capabilities.mobile.redirect_uris[0]!;
    const tokens = new TokenStore(memoryStore());

    // An old app cannot sign in: refused before the password is looked at.
    const old0 = phone(OLD, tokens, url, clientId, redirect);
    const refused = await old0.auth
      .signIn('technician@acme.example', PASSWORD)
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(UpdateRequiredError);
    expect(signInMessage(refused)).toMatch(/newer version of the app/);
    expect(old0.gate.snapshot()).toMatchObject({ required: true, minVersion: '0.3.1' });

    // The current app signs in and hears the minimum on every answer.
    const current = phone(CURRENT, tokens, url, clientId, redirect);
    expect((await current.auth.signIn('technician@acme.example', PASSWORD)).status).toBe(
      'signed-in',
    );
    const me = await current.api.GET('/v1/auth/me');
    expect(me.response.status).toBe(200);
    expect(current.gate.snapshot()).toMatchObject({ required: false, minVersion: '0.3.1' });

    // The same phone, signed in, now runs an app older than the server's minimum.
    const asset = await post<{ id: string; asset_tag: string; label_code: string }>(
      admin.api,
      '/v1/assets',
      { category_id: category, name: `AppVer ${variant} ${run}`, location_id: room.id },
    );
    const old = phone(OLD, tokens, url, clientId, redirect);
    const storage = queueFile();
    const first = await queueFor(old, storage);
    const draft: DraftAction = {
      kind: 'checkout',
      assetId: asset.id,
      assetTag: asset.asset_tag,
      labelCode: asset.label_code,
      summary: `Check out ${asset.asset_tag}`,
      body: { person_id: person, note: `app version ${run}` },
      key: crypto.randomUUID(),
      ifMatch: null,
      photos: [],
    };
    const outcome = await first.box.submit(draft);
    expect(outcome.status).toBe('queued');
    expect(first.box.snapshot().entries[0]).toMatchObject({
      state: 'waiting',
      key: draft.key,
      error: { code: 'app-update-required', status: 426 },
    });
    expect(old.gate.snapshot()).toMatchObject({ required: true, minVersion: '0.3.1' });
    expect(await first.box.drain()).toMatchObject({ sent: 0, waiting: 1 });
    // Nothing reached the asset, and the phone is still signed in.
    const before = await admin.api.GET('/v1/assets/{id}/assignments', {
      params: { path: { id: asset.id }, query: { limit: 10 } },
    });
    expect(before.data!.data).toHaveLength(0);
    expect(await old.auth.isSignedIn()).toBe(true);

    // "Updated": the newer app opens the same queue file and sends the action, once.
    const updated = phone(CURRENT, tokens, url, clientId, redirect);
    const second = await queueFor(updated, queueFile(storage.text()));
    expect(second.box.snapshot().entries.map((e) => e.key)).toEqual([draft.key]);
    expect(await second.box.drain()).toMatchObject({ sent: 1, waiting: 0, failed: 0 });
    const after = await admin.api.GET('/v1/assets/{id}/assignments', {
      params: { path: { id: asset.id }, query: { limit: 10 } },
    });
    expect(after.data!.data).toHaveLength(1);
    expect(after.data!.data[0]).toMatchObject({ checked_in_at: null });
    await updated.auth.signOut();
  });
});
