/**
 * Scanning against a real API (0.3.2: M3-SCAN-01, M3-SCAN-02): the app's own resolve and card code
 * (`resolveCode`, `cardFromResolve`, `enrichCard`) with a phone's bearer token, for both label forms
 * and every way a code must read "not found" without leaking anything:
 * `MOBILE_IT_SERVER=http://<host>:38000 MAILPIT_API_URL=http://<host>:38825 pnpm --filter
 * @assettracker/mobile test:live` (the `live-js` project) on a stack with the demo seed. Skipped
 * without MOBILE_IT_SERVER; the location-scoped user needs Mailpit (its invitation), else that case is
 * skipped.
 *
 * Every case runs with Node's fetch and with a fetch whose responses are not instances of the global
 * `Response`, as Expo's fetch answers on a phone (AUDIT B.41).
 */
import { deflateSync } from 'node:zlib';
import { createTypedClient } from '@assettracker/api-client';
import { AuthClient, AuthError } from '../lib/auth-client';
import { cardFromResolve, enrichCard } from '../lib/asset-card';
import { createPkcePair } from '../lib/pkce';
import { cardActions, resolveCode } from '../lib/scan';
import { checkServer } from '../lib/server';
import { TokenStore } from '../lib/storage';
import {
  FETCH_VARIANTS,
  type FetchVariant,
  fetchFor,
  memoryStore,
  OWNER_TOTP,
  PASSWORD,
  totp,
} from './live-helpers';

const SERVER = process.env.MOBILE_IT_SERVER;
const MAILPIT = process.env.MAILPIT_API_URL;
const live = SERVER ? describe : describe.skip;

jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = `${Date.now().toString(36)}`;

/** A phone signed in as `email` (the owner with a fresh TOTP step). */
async function phone(email: string, variant: FetchVariant = 'node', password = PASSWORD) {
  const fetchFn = fetchFor(variant);
  const check = await checkServer(SERVER!, {
    allowHttp: true,
    appVersion: '0.3.2',
    fetch: fetchFn,
  });
  if (!check.ok) throw new Error(`server check failed: ${check.reason}`);
  const auth = new AuthClient({
    server: {
      url: check.url,
      clientId: check.capabilities.mobile.client_id,
      redirectUri: check.capabilities.mobile.redirect_uris[0]!,
    },
    tokens: new TokenStore(memoryStore()),
    // a device id is [A-Za-z0-9._:-]{8,128}: no "@"
    device: {
      id: `it-scan-${email.replace(/[^A-Za-z0-9.-]/g, '.')}-${variant}-${run}`,
      name: 'Scan phone',
      platform: 'android',
    },
    createPkce: createPkcePair,
    fetch: fetchFn,
  });
  // The owner's TOTP steps are shared with the other live files running at the same time: a step is
  // accepted once (and never an older one), so wait for the next step until one is ours.
  for (let attempt = 0; attempt < 10 && !(await auth.isSignedIn()); attempt++) {
    const first = await auth.signIn(email, password);
    if (first.status === 'signed-in') break;
    if (first.status !== 'mfa') throw new Error(`unexpected sign-in step ${first.status}`);
    try {
      await auth.verifySecondFactor(first.challengeId, 'totp', totp(OWNER_TOTP, 1));
    } catch (err) {
      if (!(err instanceof AuthError) || err.code !== 'mfa-invalid-code') throw err;
      await sleep(31_000 - (Date.now() % 30_000) + Math.floor(Math.random() * 3000));
    }
  }
  if (!(await auth.isSignedIn())) throw new Error(`${email} could not sign in`);
  const api = createTypedClient({ baseUrl: check.url, fetch: auth.authorizedFetch });
  return { auth, api };
}

/** A 2x2 PNG (valid, so the worker makes a thumbnail of it). */
function tinyPng(): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

interface Made {
  id: string;
  asset_tag: string;
  label_code: string;
}

/** What the tests scan: made once by the asset manager (and the owner for the scoped user). */
const fixture: {
  siteIn?: { id: string; name: string };
  room?: { id: string; name: string };
  inside?: Made;
  outside?: Made;
  model?: { id: string; name: string; manufacturer: string | null };
  category?: { id: string; name: string };
  photo?: boolean;
  globex?: { label_code: string; asset_tag: string };
  scoped?: { email: string; password: string };
} = {};

async function makeFixture() {
  const { api, auth } = await phone('admin@acme.example');
  const post = async <T>(path: string, body: unknown): Promise<T> => {
    const { data } = await (
      api.POST as unknown as (p: string, i: { body: unknown }) => Promise<{ data: T }>
    )(path, { body });
    return data;
  };
  const siteIn = await post<{ id: string; name: string }>('/v1/locations', {
    name: `Scan In ${run}`,
    kind: 'site',
  });
  const room = await post<{ id: string; name: string }>('/v1/locations', {
    name: `Room ${run}`,
    kind: 'room',
    parent_id: siteIn.id,
  });
  const siteOut = await post<{ id: string }>('/v1/locations', {
    name: `Scan Out ${run}`,
    kind: 'site',
  });
  const models = (await api.GET('/v1/models', { params: { query: { limit: 50 } } })).data!.data;
  const model = models.find((m) => m.manufacturer_id)!;
  const manufacturer = (
    await api.GET('/v1/manufacturers/{id}', { params: { path: { id: model.manufacturer_id! } } })
  ).data!.name;
  const category = (
    await api.GET('/v1/categories/{id}', { params: { path: { id: model.category_id } } })
  ).data!;
  const inside = await post<Made>('/v1/assets', {
    category_id: model.category_id,
    model_id: model.id,
    name: `Scan laptop ${run}`,
    serial: `SCAN-${run}`,
    location_id: room.id,
  });
  const outside = await post<Made>('/v1/assets', {
    category_id: model.category_id,
    name: `Scan laptop out ${run}`,
    location_id: siteOut.id,
  });
  Object.assign(fixture, {
    siteIn,
    room,
    inside,
    outside,
    model: { id: model.id, name: model.name, manufacturer },
    category: { id: category.id, name: category.name },
  });

  // A picture for the card: upload, wait for the virus scan and the thumbnail, set it as the picture.
  try {
    const png = tinyPng();
    const created = await post<{
      attachment: { id: string };
      upload: { url: string; headers?: Record<string, string> };
    }>('/v1/attachments', {
      entity_type: 'asset',
      entity_id: inside.id,
      kind: 'photo',
      filename: 'scan.png',
      content_type: 'image/png',
      size_bytes: png.byteLength,
    });
    const put = await fetch(created.upload.url, {
      method: 'PUT',
      headers: { 'content-type': 'image/png', ...(created.upload.headers ?? {}) },
      body: png as unknown as BodyInit,
    });
    if (!put.ok) throw new Error(`upload PUT ${put.status}`);
    await post(`/v1/attachments/${created.attachment.id}/complete`, {});
    for (let i = 0; i < 60; i++) {
      const a = (
        await api.GET('/v1/attachments/{id}', { params: { path: { id: created.attachment.id } } })
      ).data!;
      if (a.scan_status === 'clean' && a.thumbnail_url) break;
      await sleep(1000);
    }
    const current = await api.GET('/v1/assets/{id}', { params: { path: { id: inside.id } } });
    await api.PATCH('/v1/assets/{id}', {
      params: {
        path: { id: inside.id },
        header: { 'If-Match': current.response.headers.get('etag') ?? '' },
      },
      body: { image_attachment_id: created.attachment.id },
    });
    fixture.photo = true;
  } catch (err) {
    console.warn(`no picture for the card (${String(err)}): the picture case is skipped`);
  }
  await auth.signOut();

  // Another organisation's label.
  const globex = await phone('technician@globex.example');
  const g = (await globex.api.GET('/v1/assets', { params: { query: { limit: 1 } } })).data!
    .data[0]!;
  fixture.globex = { label_code: g.label_code!, asset_tag: g.asset_tag };
  await globex.auth.signOut();

  // A technician limited to "Scan In" (invited by the owner, the invitation read from Mailpit).
  if (MAILPIT) {
    const owner = await phone('owner@acme.example');
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const technician = roles.find((r) => r.key === 'technician')!;
    const email = `scan-scoped-${run}@acme.example`;
    await (owner.api.POST as unknown as (p: string, i: { body: unknown }) => Promise<unknown>)(
      '/v1/users',
      {
        body: {
          email,
          display_name: `Scan Scoped ${run}`,
          role_assignments: [
            { role_id: technician.id, scope_type: 'location', location_id: siteIn.id },
          ],
        },
      },
    );
    await owner.auth.signOut();
    let token: string | null = null;
    for (let i = 0; i < 60 && !token; i++) {
      const res = await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
      );
      const found = ((await res.json()) as { messages?: Array<{ ID: string }> }).messages?.[0];
      if (found) {
        const text = (
          (await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()) as {
            Text: string;
          }
        ).Text;
        token = decodeURIComponent(/token=([^\s&>"')\]]+)/.exec(text)![1]!);
      } else await sleep(500);
    }
    if (!token) throw new Error(`no invitation mail to ${email}`);
    const password = `Scan-${run}-Passw0rd!`;
    const accepted = await fetch(`${SERVER}/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        password,
        display_name: `Scan Scoped ${run}`,
        accept_terms: true,
      }),
    });
    if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
    fixture.scoped = { email, password };
  }
}

live('scanning against a live API', () => {
  beforeAll(async () => {
    await makeFixture();
  }, 420_000);

  describe.each(FETCH_VARIANTS)('%s fetch', (variant) => {
    let tech: Awaited<ReturnType<typeof phone>>;
    beforeAll(async () => {
      tech = await phone('technician@acme.example', variant);
    });
    afterAll(async () => {
      await tech.auth.signOut();
    });

    it("a label's QR URL (any host) resolves to the asset and the card matches the API", async () => {
      const { inside, room, siteIn, model, category } = fixture as Required<typeof fixture>;
      for (const url of [
        `http://192.168.1.101:3001/s/${inside.label_code}`,
        `https://assets.example.org/s/${inside.label_code}/`,
      ]) {
        const outcome = await resolveCode(tech.api, url);
        expect(outcome.kind).toBe('asset');
        if (outcome.kind !== 'asset') return;
        expect(outcome.result.match_type).toBe('label_code');
        expect(outcome.result.asset.id).toBe(inside.id);
      }
      const outcome = await resolveCode(tech.api, `http://10.0.0.9/s/${inside.label_code}`);
      if (outcome.kind !== 'asset') throw new Error(outcome.kind);
      const first = cardFromResolve(outcome.result);
      expect(first).toMatchObject({ tag: inside.asset_tag, title: `Scan laptop ${run}` });
      // a technician may check an asset in stock out (shown as coming in 0.3.3)
      expect(cardActions(first.allowed).map((a) => a.key)).toContain('checkout');

      const card = await enrichCard(tech.api, first);
      const api = (await tech.api.GET('/v1/assets/{id}', { params: { path: { id: inside.id } } }))
        .data!;
      expect(card).toMatchObject({
        id: api.id,
        tag: api.asset_tag,
        labelCode: api.label_code,
        name: api.name,
        serial: `SCAN-${run}`,
        status: { name: api.status!.name, stateType: api.status!.state_type },
        holder: null,
        model: `${model.manufacturer} ${model.name}`,
        category: category.name,
        location: `${siteIn.name} / ${room.name}`,
      });
      if (fixture.photo) {
        expect(card.photoUrl).toMatch(/^https?:\/\//);
        const img = await fetch(card.photoUrl!);
        expect(img.status).toBe(200);
        expect(img.headers.get('content-type')).toMatch(/^image\//);
      }
    });

    it('a Code128 label (the asset tag) resolves to the same asset', async () => {
      const { inside } = fixture as Required<typeof fixture>;
      const outcome = await resolveCode(tech.api, inside.asset_tag);
      expect(outcome).toMatchObject({
        kind: 'asset',
        result: { match_type: 'asset_tag', asset: { id: inside.id } },
      });
    });

    it('an unknown code is "not found"', async () => {
      expect(await resolveCode(tech.api, `NO-SUCH-${run}`)).toEqual({
        kind: 'not-found',
        code: `NO-SUCH-${run}`,
      });
      expect((await resolveCode(tech.api, `http://192.168.1.101:3001/s/ZZ${run}`)).kind).toBe(
        'not-found',
      );
    });

    it('another organisation\'s label is "not found"; its tag finds this organisation\'s own asset', async () => {
      const { globex } = fixture as Required<typeof fixture>;
      expect(
        await resolveCode(tech.api, `http://192.168.1.101:3001/s/${globex.label_code}`),
      ).toEqual({ kind: 'not-found', code: globex.label_code });
      // the demo tags are the same in every organisation on purpose: Acme's own asset answers
      const own = await resolveCode(tech.api, globex.asset_tag);
      if (own.kind === 'asset') {
        expect(own.result.asset.label_code).not.toBe(globex.label_code);
      } else {
        expect(own.kind).toBe('not-found');
      }
    });

    it('a viewer gets the card with no actions', async () => {
      const viewer = await phone('viewer@acme.example', variant);
      const { inside } = fixture as Required<typeof fixture>;
      const outcome = await resolveCode(viewer.api, inside.label_code);
      if (outcome.kind !== 'asset') throw new Error(outcome.kind);
      expect(outcome.result.allowed_actions).toEqual([]);
      expect(cardActions(outcome.result.allowed_actions)).toEqual([]);
      const card = await enrichCard(viewer.api, cardFromResolve(outcome.result));
      expect(card.location).toBe(`${fixture.siteIn!.name} / ${fixture.room!.name}`);
      await viewer.auth.signOut();
    });

    (MAILPIT ? it : it.skip)(
      'a technician limited to one site: inside it the card, outside it "not found" (label and tag)',
      async () => {
        const { inside, outside, scoped, siteIn, room } = fixture as Required<typeof fixture>;
        const limited = await phone(scoped.email, variant, scoped.password);
        const me = (await limited.api.GET('/v1/auth/me')).data!;
        expect(me.location_scope?.locations.map((l) => l.id)).toEqual([siteIn.id]);

        const ok = await resolveCode(
          limited.api,
          `http://192.168.1.101:3001/s/${inside.label_code}`,
        );
        if (ok.kind !== 'asset') throw new Error(ok.kind);
        const card = await enrichCard(limited.api, cardFromResolve(ok.result));
        expect(card.location).toBe(`${siteIn.name} / ${room.name}`);

        expect(
          await resolveCode(limited.api, `http://192.168.1.101:3001/s/${outside.label_code}`),
        ).toEqual({ kind: 'not-found', code: outside.label_code });
        expect(await resolveCode(limited.api, outside.asset_tag)).toEqual({
          kind: 'not-found',
          code: outside.asset_tag,
        });
        await limited.auth.signOut();
      },
    );
  });
});
