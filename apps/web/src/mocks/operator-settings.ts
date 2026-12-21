import type { components } from '@assettracker/api-client';
import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { checkIfMatch, etagOf, problem } from './http';
import { audit, guard } from './operator-handlers';
import { onMockReset } from './state';

/**
 * Mock of the operator console's Settings and of the public settings (ED-101), mirroring
 * apps/api/src/operator/operator-settings.service.ts: a draft mail account is switched on only after its test, a
 * stored secret is asked again with another host, user or client ID, every change needs `If-Match` and the code.
 * MOCK ONLY: the host `fail.example.com` fails its test, an image is kept as it was uploaded (the API re-encodes it),
 * and only that a secret is stored is remembered, never the secret.
 */
type Email = components['schemas']['OperatorEmailSettings'];
type Draft = NonNullable<Email['draft']>;
type Branding = components['schemas']['OperatorBrandingSettings'];
type General = components['schemas']['OperatorGeneralSettings'];
type Company = components['schemas']['OperatorCompany'];
type Kind = 'logo' | 'favicon';
type TabName = 'email' | 'branding' | 'general';
type Body = Record<string, unknown>;

const KEY = 'at-mock-settings';

interface State {
  versions: Record<TabName, number>;
  changed: Partial<Record<TabName, { at: string; by: string }>>;
  inForce: Email['in_force'];
  draft: Draft | null;
  images: Partial<Record<Kind, { url: string; width: number; height: number }>>;
  /** The uploaded files by address (base64). */
  files: Record<string, { type: string; data: string }>;
  general: Pick<General, 'support_email' | 'signup' | 'company' | 'google' | 'microsoft'>;
}

const seed = (): State => ({
  versions: { email: 1, branding: 1, general: 1 },
  changed: {},
  inForce: null,
  draft: null,
  images: {},
  files: {},
  general: { support_email: null, signup: 'server', company: null, google: null, microsoft: null },
});

let memory: State | undefined;
function state(): State {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) memory = JSON.parse(raw) as State;
  } catch {
    // storage unavailable: the seed
  }
  memory ??= seed();
  return memory;
}
onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

function mutate(change: (s: State) => void): void {
  change(state());
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state()));
  } catch {
    // memory only
  }
}

const lastChange = (tab: TabName) => ({
  updated_at: state().changed[tab]?.at ?? null,
  updated_by: state().changed[tab]?.by ?? null,
});

const VIEWS = {
  email: (): Email => ({
    source: state().inForce ? 'console' : 'server',
    in_force: state().inForce,
    server: { host: 'smtp.server.example', from: 'Axemtra <no-reply@assettracker.test>' },
    draft: state().draft,
    can_switch_on: state().draft?.last_test?.ok === true,
    test_recipient: MOCK_OPERATOR.email,
    ...lastChange('email'),
  }),
  branding: (): Branding => ({
    logo: state().images.logo ?? null,
    favicon: state().images.favicon ?? null,
    ...lastChange('branding'),
  }),
  general: (): General => ({
    ...state().general,
    server: {
      support_email: SUPPORT_EMAIL,
      signup: true,
      company: {
        legal_name: 'Example Software Private Limited',
        address: '1 Example Road, Kolkata',
        gstin: null,
        state_code: '19',
      },
      google: false,
      microsoft: false,
    },
    redirect_uris: {
      google: 'https://app.assettracker.test/auth/callback/google/',
      microsoft: 'https://app.assettracker.test/auth/callback/microsoft/',
    },
    ...lastChange('general'),
  }),
};

const answer = (tab: TabName): Response =>
  HttpResponse.json(VIEWS[tab](), {
    headers: { etag: etagOf(state().versions[tab]), 'cache-control': 'no-store' },
  });

/** A stored secret as it is answered: the last 4 characters of one long enough. */
const secretOf = (value: string) => ({
  set: true,
  last4: value.length >= 12 ? value.slice(-4) : null,
});
const refuse = (pointer: string, message: string, code = 'required') =>
  problem(422, 'validation', 'Validation failed', { errors: [{ pointer, code, message }] });
const notReady = (detail: string) =>
  problem(409, 'settings-not-ready', 'The settings are not ready for this', { detail });

/** The session and the version of a change, in the API's order: the body, or the refusal. */
async function open(request: Request, tab: TabName): Promise<Body | Response> {
  const denied = guard(request, true) ?? checkIfMatch(request, state().versions[tab]);
  if (denied) return denied;
  const raw = await request.text();
  return raw ? (JSON.parse(raw) as Body) : {};
}

/** The end of every change: the authenticator code, then the change, its audit entry and the new version. */
function commit(
  tab: TabName,
  action: string,
  code: unknown,
  detail: Body,
  change: (s: State) => void,
): Response {
  if (code !== MOCK_OPERATOR.code) {
    audit(action, 'failed', null, { reason: 'code' });
    return problem(422, 'mfa-invalid-code', 'Invalid code', {
      detail: 'The authenticator code is not right.',
    });
  }
  mutate((s) => {
    change(s);
    s.versions[tab] += 1;
    s.changed[tab] = { at: new Date().toISOString(), by: MOCK_OPERATOR.email };
  });
  audit(action, 'succeeded', null, detail);
  return answer(tab);
}

/** A new address for every upload, like the API's (there: the SHA-256 of the image). */
const newImageUrl = () =>
  `/v1/public/images/${Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('')}.png`;

/** Width and height from a PNG's header; any other file counts as a wide logo or a square icon. */
function sizeOf(data: string, kind: Kind) {
  const bytes = atob(data.slice(0, 64));
  const at = (i: number) =>
    [0, 1, 2, 3].reduce((n, k) => n * 256 + (bytes.charCodeAt(i + k) || 0), 0);
  if (bytes.slice(1, 4) === 'PNG') return { width: at(16), height: at(20) };
  return kind === 'logo' ? { width: 300, height: 100 } : { width: 96, height: 96 };
}
const isKind = (value: unknown): value is Kind => value === 'logo' || value === 'favicon';

export const operatorSettingsHandlers: HttpHandler[] = [
  http.get('/v1/public/settings', () =>
    HttpResponse.json(
      {
        support_email: state().general.support_email ?? SUPPORT_EMAIL,
        logo: state().images.logo ?? null,
        favicon: state().images.favicon ?? null,
      },
      { headers: { 'cache-control': 'public, max-age=60' } },
    ),
  ),
  http.get('/v1/public/images/:name', ({ params }) => {
    const file = state().files[`/v1/public/images/${String(params.name)}`];
    if (!file) return problem(404, 'not-found', 'Image not found.');
    const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
    return new HttpResponse(bytes, { headers: { 'content-type': file.type } });
  }),

  ...(['email', 'branding', 'general'] as const).map((tab) =>
    http.get(`/v1/operator/settings/${tab}`, ({ request }) => guard(request) ?? answer(tab)),
  ),

  http.put('/v1/operator/settings/email', async ({ request }) => {
    const body = await open(request, 'email');
    if (body instanceof Response) return body;
    const base = state().draft ?? state().inForce;
    const account = {
      host: String(body.host),
      port: Number(body.port),
      security: body.security as Draft['security'],
      username: body.username as string | null,
      from_name: String(body.from_name),
      from_email: String(body.from_email),
    };
    if (/^(localhost$|127\.|10\.|192\.168\.|169\.254\.)/.test(account.host))
      return refuse(
        '/host',
        'This host is on a private or reserved network. The server will not connect to it.',
        'blocked-address',
      );
    const typed = body.password as string | undefined;
    const kept = base?.host === account.host && base.username === account.username;
    let password = { set: false, last4: null as string | null };
    if (account.username) {
      if (typed) password = secretOf(typed);
      else if (kept && base.password.set) password = base.password;
      else
        return refuse(
          '/password',
          'Enter the password: it is asked again when the host or the user name changes.',
        );
    }
    const changed: string[] = (Object.keys(account) as Array<keyof typeof account>).filter(
      (k) => account[k] !== base?.[k],
    );
    if (typed) changed.push('password');
    return commit('email', 'operator.settings.email_saved', body.code, { changed }, (s) => {
      s.draft = { ...account, password, last_test: null };
    });
  }),
  http.post('/v1/operator/settings/email/test', async ({ request }) => {
    const body = await open(request, 'email');
    if (body instanceof Response) return body;
    const { draft } = state();
    if (!draft) return notReady('There is no saved mail account to test. Save one first.');
    const ok = draft.host !== 'fail.example.com';
    mutate((s) => {
      s.versions.email += 1;
      s.draft!.last_test = {
        at: new Date().toISOString(),
        ok,
        error: ok
          ? null
          : 'The mail server did not accept the user name or the password. Check both.',
      };
    });
    audit('operator.settings.email_tested', ok ? 'succeeded' : 'failed', null, {
      host: draft.host,
      ...(ok ? {} : { reason: 'not-sent' }),
    });
    return answer('email');
  }),
  http.post('/v1/operator/settings/email/switch-on', async ({ request }) => {
    const body = await open(request, 'email');
    if (body instanceof Response) return body;
    const { draft } = state();
    if (!draft?.last_test?.ok)
      return notReady(
        'Send a test email first: only an account that passed its test can be switched on.',
      );
    const { last_test: _test, ...account } = draft;
    const detail = { host: draft.host };
    return commit('email', 'operator.settings.email_switched_on', body.code, detail, (s) => {
      s.inForce = account;
      s.draft = null;
    });
  }),
  http.post('/v1/operator/settings/email/use-server', async ({ request }) => {
    const body = await open(request, 'email');
    if (body instanceof Response) return body;
    const { inForce } = state();
    if (!inForce) return notReady("The server's mail settings are already in use.");
    return commit('email', 'operator.settings.email_switched_off', body.code, {}, (s) => {
      s.draft ??= { ...inForce, last_test: null };
      s.inForce = null;
    });
  }),

  http.put('/v1/operator/settings/branding/:kind', async ({ request, params }) => {
    const { kind } = params;
    if (!isKind(kind)) return problem(400, 'bad-request', 'logo or favicon');
    const body = await open(request, 'branding');
    if (body instanceof Response) return body;
    const data = String(body.data_base64);
    const url = newImageUrl();
    const detail = { changed: [kind] };
    return commit('branding', 'operator.settings.branding_updated', body.code, detail, (s) => {
      s.files[url] = { type: String(body.content_type), data };
      s.images[kind] = { url, ...sizeOf(data, kind) };
    });
  }),
  http.post('/v1/operator/settings/branding/:kind/use-default', async ({ request, params }) => {
    const { kind } = params;
    if (!isKind(kind)) return problem(400, 'bad-request', 'logo or favicon');
    const body = await open(request, 'branding');
    if (body instanceof Response) return body;
    const detail = { changed: [kind] };
    return commit('branding', 'operator.settings.branding_updated', body.code, detail, (s) => {
      delete s.images[kind];
    });
  }),

  http.put('/v1/operator/settings/general', async ({ request }) => {
    const body = await open(request, 'general');
    if (body instanceof Response) return body;
    const before = state().general;
    const next: State['general'] = {
      support_email: body.support_email as string | null,
      signup: body.signup as General['signup'],
      company: body.company as Company | null,
      google: null,
      microsoft: null,
    };
    for (const p of ['google', 'microsoft'] as const) {
      const keys = body[p] as { client_id: string; client_secret?: string; tenant?: string } | null;
      if (!keys) continue;
      const kept = before[p]?.client_id === keys.client_id ? before[p].client_secret : undefined;
      const client_secret = keys.client_secret ? secretOf(keys.client_secret) : kept;
      if (!client_secret)
        return refuse(
          `/${p}/client_secret`,
          'Enter the client secret: it is asked again when the client ID changes.',
        );
      if (p === 'google') next.google = { client_id: keys.client_id, client_secret };
      else
        next.microsoft = {
          client_id: keys.client_id,
          client_secret,
          tenant: keys.tenant ?? 'common',
        };
    }
    const changed = (Object.keys(next) as Array<keyof typeof next>).filter(
      (k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]),
    );
    return commit('general', 'operator.settings.general_updated', body.code, { changed }, (s) => {
      s.general = next;
    });
  }),
];
