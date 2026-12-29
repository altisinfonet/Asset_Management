import type { components } from '@axemtra/api-client';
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
 *
 * Storage (ED-102, operator-storage-settings.service.ts): the bucket's name decides the test: `wrong-key` (step 1
 * fails), `no-cors-files` (the browser is refused), `missing-files` (12 of 200 are missing); any other passes.
 */
type Email = components['schemas']['OperatorEmailSettings'];
type Draft = NonNullable<Email['draft']>;
type Branding = components['schemas']['OperatorBrandingSettings'];
type General = components['schemas']['OperatorGeneralSettings'];
type Company = components['schemas']['OperatorCompany'];
type Storage = components['schemas']['OperatorStorageSettings'];
type StorageAccount = components['schemas']['OperatorStorageAccount'];
type StorageDraft = NonNullable<Storage['draft']>;
type Kind = 'logo' | 'favicon';
type TabName = 'email' | 'branding' | 'general' | 'storage';
type Body = Record<string, unknown>;

const KEY = 'at-mock-settings-2';

interface State {
  versions: Record<TabName, number>;
  changed: Partial<Record<TabName, { at: string; by: string }>>;
  inForce: Email['in_force'];
  draft: Draft | null;
  images: Partial<Record<Kind, { url: string; width: number; height: number }>>;
  /** The uploaded files by address (base64). */
  files: Record<string, { type: string; data: string }>;
  general: Pick<General, 'support_email' | 'signup' | 'company' | 'google' | 'microsoft'>;
  storage: {
    /** A test sets it: a server that keeps its files on its own disk. */
    readOnly: boolean;
    /** A test clears it: the master key was changed. */
    keyReadable: boolean;
    inForce: StorageAccount | null;
    draft: StorageDraft | null;
    /** The test file the browser uploaded. */
    uploaded: string | null;
  };
}

const SERVER_STORAGE = {
  provider: 'r2',
  bucket: 'axemtra-files',
  address: `https://${'5e'.repeat(16)}.r2.cloudflarestorage.com`,
} as const;
const addressOf = (
  a: Pick<StorageAccount, 'provider' | 'bucket' | 'account_id' | 'jurisdiction' | 'region'>,
) =>
  a.provider === 'r2'
    ? `https://${a.account_id}${a.jurisdiction === 'eu' ? '.eu' : ''}.r2.cloudflarestorage.com`
    : `https://${a.bucket}.s3.${a.region}.amazonaws.com`;
const WAITING = { status: 'waiting', code: null, message: null } as const;
const PASSED = { status: 'passed', code: null, message: null } as const;
const NOT_TESTED = {
  server: WAITING,
  browser: WAITING,
  files: { ...WAITING, checked: 0, missing: 0 },
};
const HOUR_MS = 60 * 60_000;

const seed = (): State => ({
  versions: { email: 1, branding: 1, general: 1, storage: 1 },
  changed: {},
  inForce: null,
  draft: null,
  images: {},
  files: {},
  general: { support_email: null, signup: 'server', company: null, google: null, microsoft: null },
  storage: { readOnly: false, keyReadable: true, inForce: null, draft: null, uploaded: null },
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
    touch_icon: touchIcon(),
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
        cin: null,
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
  storage: (): Storage => {
    const { readOnly, keyReadable, inForce, draft } = state().storage;
    const steps = draft?.steps;
    const passed =
      steps?.server.status === 'passed' &&
      steps.browser.status === 'passed' &&
      (steps.files.status === 'passed' || steps.files.status === 'not_needed');
    return {
      source: inForce ? 'console' : 'server',
      read_only: readOnly,
      in_force: inForce,
      key_readable: keyReadable,
      server: readOnly ? { provider: 'local', bucket: null, address: null } : SERVER_STORAGE,
      draft,
      can_switch_on: passed,
      test_valid_until: passed
        ? new Date(Date.parse(draft!.tested_at!) + HOUR_MS).toISOString()
        : null,
      browser_test: null,
      cors_rule: JSON.stringify(
        [
          {
            AllowedOrigins: ['https://app.assettracker.test'],
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['content-type', 'if-none-match'],
            ExposeHeaders: ['etag'],
            MaxAgeSeconds: 3600,
          },
        ],
        null,
        2,
      ),
      ...lastChange('storage'),
    };
  },
};

const answer = (tab: TabName, more: Partial<Storage> = {}): Response =>
  HttpResponse.json(
    { ...VIEWS[tab](), ...more },
    {
      headers: { etag: etagOf(state().versions[tab]), 'cache-control': 'no-store' },
    },
  );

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
/** The mock keeps one file for both; the server makes a larger one for the home screen. */
function touchIcon() {
  const icon = state().images.favicon;
  return icon ? { ...icon, width: 180, height: 180 } : null;
}
const isKind = (value: unknown): value is Kind => value === 'logo' || value === 'favicon';

export const operatorSettingsHandlers: HttpHandler[] = [
  http.get('/v1/public/settings', () =>
    HttpResponse.json(
      {
        support_email: state().general.support_email ?? SUPPORT_EMAIL,
        logo: state().images.logo ?? null,
        favicon: state().images.favicon ?? null,
        touch_icon: touchIcon(),
        file_origins: [SERVER_STORAGE.address],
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

  ...(['email', 'branding', 'general', 'storage'] as const).map((tab) =>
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

  http.put('/v1/operator/settings/storage', async ({ request }) => {
    const body = await open(request, 'storage');
    if (body instanceof Response) return body;
    const { inForce, draft } = state().storage;
    const base = draft ?? inForce;
    const account = {
      provider: body.provider as StorageAccount['provider'],
      bucket: String(body.bucket),
      access_key_id: String(body.access_key_id),
      account_id: (body.account_id as string | undefined) ?? null,
      jurisdiction: (body.jurisdiction as StorageAccount['jurisdiction'] | undefined) ?? null,
      region: (body.region as string | undefined) ?? null,
    };
    const changed: string[] = (Object.keys(account) as Array<keyof typeof account>).filter(
      (k) => account[k] !== (base?.[k] ?? null),
    );
    const typed = body.secret_key as string | undefined;
    if (!typed && (changed.length > 0 || !base))
      return refuse(
        '/secret_key',
        'Enter the secret key: it is asked again when anything else changes.',
      );
    if (typed) changed.push('secret_key');
    const secret_key = typed ? secretOf(typed) : base!.secret_key;
    const address = addressOf(account);
    const inUse = inForce ?? SERVER_STORAGE;
    return commit('storage', 'operator.settings.storage_saved', body.code, { changed }, (s) => {
      s.storage.draft = {
        ...account,
        secret_key,
        address,
        same_bucket: address === inUse.address && account.bucket === inUse.bucket,
        tested_at: null,
        steps: NOT_TESTED,
      };
    });
  }),
  http.post('/v1/operator/settings/storage/test', async ({ request }) => {
    const body = await open(request, 'storage');
    if (body instanceof Response) return body;
    const { draft } = state().storage;
    if (!draft) return notReady('There is no saved storage account to test. Save one first.');
    const works = draft.bucket !== 'wrong-key';
    const missing = draft.bucket === 'missing-files' ? 12 : 0;
    const files: StorageDraft['steps']['files'] = !works
      ? NOT_TESTED.files
      : draft.same_bucket
        ? { status: 'not_needed', code: null, message: null, checked: 0, missing: 0 }
        : missing > 0
          ? {
              status: 'failed',
              code: 'files-missing',
              message: `${missing} of 200 checked files are missing in the new storage.`,
              checked: 200,
              missing,
            }
          : { ...PASSED, checked: 200, missing: 0 };
    mutate((s) => {
      s.versions.storage += 1;
      s.storage.uploaded = null;
      s.storage.draft!.tested_at = new Date().toISOString();
      s.storage.draft!.steps = {
        server: works
          ? PASSED
          : {
              status: 'failed',
              code: 'wrong-key',
              message:
                'The storage did not accept the access key ID or the secret key. Check both.',
            },
        browser: WAITING,
        files,
      };
    });
    const failed = !works || missing > 0;
    audit('operator.settings.storage_tested', failed ? 'failed' : 'succeeded', null, {
      provider: draft.provider,
      bucket: draft.bucket,
    });
    const url = `${draft.address}/storage-test.txt?bucket=${draft.bucket}`;
    return answer('storage', {
      browser_test: works
        ? {
            upload_url: url,
            upload_headers: { 'content-type': 'text/plain', 'if-none-match': '*' },
            download_url: url,
            content: `Storage test ${draft.bucket}`,
          }
        : null,
    });
  }),
  http.post('/v1/operator/settings/storage/test/browser', async ({ request }) => {
    const body = await open(request, 'storage');
    if (body instanceof Response) return body;
    const { draft, uploaded } = state().storage;
    if (!draft?.tested_at)
      return notReady('There is no test waiting for the browser. Start the test again.');
    const ok = body.result === 'ok' && uploaded !== null;
    mutate((s) => {
      s.versions.storage += 1;
      s.storage.uploaded = null;
      s.storage.draft!.steps.browser = ok
        ? PASSED
        : {
            status: 'failed',
            code: body.result === 'download-failed' ? 'download-blocked' : 'upload-blocked',
            message: 'Your browser could not upload a file to the storage.',
          };
    });
    audit('operator.settings.storage_tested', ok ? 'succeeded' : 'failed', null, {
      provider: draft.provider,
      bucket: draft.bucket,
      browser: ok ? 'passed' : 'failed',
    });
    return answer('storage');
  }),
  http.post('/v1/operator/settings/storage/switch-on', async ({ request }) => {
    const body = await open(request, 'storage');
    if (body instanceof Response) return body;
    const { draft } = state().storage;
    if (!draft || !VIEWS.storage().can_switch_on)
      return notReady('Test the account first: it can be switched on after every step passed.');
    const { same_bucket: _same, tested_at: _at, steps: _steps, ...account } = draft;
    const detail = { provider: draft.provider, bucket: draft.bucket };
    return commit('storage', 'operator.settings.storage_switched_on', body.code, detail, (s) => {
      s.storage = { ...s.storage, inForce: account, draft: null, keyReadable: true };
    });
  }),
  http.post('/v1/operator/settings/storage/use-server', async ({ request }) => {
    const body = await open(request, 'storage');
    if (body instanceof Response) return body;
    const { inForce } = state().storage;
    if (!inForce) return notReady("The server's storage is already in use.");
    return commit('storage', 'operator.settings.storage_switched_off', body.code, {}, (s) => {
      s.storage.draft ??= {
        ...inForce,
        same_bucket: false,
        tested_at: null,
        steps: NOT_TESTED,
      };
      s.storage.inForce = null;
      s.storage.keyReadable = true;
    });
  }),
  // the bucket itself, as the browser sees it
  http.put('https://*/storage-test.txt', async ({ request }) => {
    if (new URL(request.url).searchParams.get('bucket') === 'no-cors-files')
      return HttpResponse.error();
    const text = await request.text();
    mutate((s) => {
      s.storage.uploaded = text;
    });
    return new HttpResponse(null);
  }),
  http.get('https://*/storage-test.txt', () => HttpResponse.text(state().storage.uploaded ?? '')),
];
