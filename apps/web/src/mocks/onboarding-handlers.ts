import type { components } from '@assettracker/api-client';
import {
  DEFAULT_TIME_ZONE,
  initialCountry,
  initialTimeZone,
  isCountryCode,
  normaliseTimeZone,
  organisationDefaults,
} from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_FRESH_TENANT } from './fixtures';
import { checkRegional, organisationRegional, setOrganisationRegional } from './language-handlers';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import { sessionOrganisation } from './org-switch-handlers';
import { findUser, loadState, onMockReset } from './state';

/**
 * Mock of the first-run set-up guide and the organisation's name and currency (M4-TOPS-03, ED-60;
 * openapi `getOnboarding`, `startOnboarding`, `dismissOnboarding`, `setOnboardingStep`,
 * `getOrganisationSettings`, `putOrganisationSettings`). One record per organisation, kept in
 * `localStorage` like the rest of the mock. The fresh organisation of the owner invitation
 * (`MOCK_INVITATIONS.owner`) starts with the guide `open`; every seeded organisation is already set up
 * (`not_offered`), so the other specs never meet the guide. Mock-only.
 */
type Onboarding = components['schemas']['Onboarding'];
type StepKey = components['schemas']['OnboardingStep']['key'];
type StepState = components['schemas']['OnboardingStep']['state'];

const STEPS: StepKey[] = ['details', 'currency', 'team', 'import', 'labels'];
const PERMISSION = 'organisation:manage';
const KEY = 'at-mock-onboarding';

interface OrgRecord {
  name: string;
  base_currency: string;
  /** ED-84: the organisation's time zone (records saved before 0.6.9 have none: Asia/Kolkata). */
  time_zone?: string;
  /** [ORG-INTL] ED-86 (records saved before 0.8.0 have none: India, Monday, April). */
  country?: string;
  first_day_of_week?: number;
  financial_year_start_month?: number;
  version: number;
  guide: Onboarding;
}

let memory: Record<string, OrgRecord> | undefined;

function all(): Record<string, OrgRecord> {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Record<string, OrgRecord>) : {};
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

/** The organisation of the mock session: the switched-to one, else the account's own. */
function currentOrganisation(): { key: string; name: string } | undefined {
  const session = loadState().session;
  if (!session) return undefined;
  const switched = sessionOrganisation(session);
  if (switched) return { key: switched.slug, name: switched.name };
  const user = findUser(session.email);
  return user ? { key: user.tenantName, name: user.tenantName } : undefined;
}

function freshGuide(status: Onboarding['status']): Onboarding {
  return {
    status,
    started_at: null,
    completed_at: null,
    dismissed_at: null,
    steps: STEPS.map((key) => ({ key, state: 'pending', at: null })),
    activation: { first_asset_at: null, hundred_assets_at: null, first_label_printed_at: null },
  };
}

function recordOf(org: { key: string; name: string }): OrgRecord {
  const records = all();
  records[org.key] ??= {
    name: org.name,
    base_currency: 'USD',
    time_zone: DEFAULT_TIME_ZONE,
    version: 1,
    guide: freshGuide(org.key === MOCK_FRESH_TENANT ? 'open' : 'not_offered'),
  };
  return records[org.key]!;
}

/**
 * ED-78: an organisation the mock's sign-up (or Create an organisation) just made: its Administrator gets the set-up
 * guide, like the real bootstrap's.
 */
export function markNewOrganisation(name: string, timeZone?: unknown, country?: unknown): void {
  // ED-86: the creating browser's country (else India) and what follows from it
  const { base_currency, ...intl } = organisationDefaults(
    initialCountry(typeof country === 'string' ? country : null),
  );
  all()[name] = {
    name,
    base_currency,
    ...intl,
    // ED-84: the creating browser's zone when it is one of the list, else Asia/Kolkata
    time_zone: initialTimeZone(typeof timeZone === 'string' ? timeZone : null),
    version: 1,
    guide: freshGuide('open'),
  };
  save();
}

const zoneOf = (record: OrgRecord) => record.time_zone ?? DEFAULT_TIME_ZONE;

/** [ORG-INTL] ED-86: an organisation of the mock from before 0.8.0 is in India, its weeks start on Monday. */
const intlOf = (record: OrgRecord) => ({
  country: record.country ?? 'IN',
  first_day_of_week: record.first_day_of_week ?? 1,
  financial_year_start_month: record.financial_year_start_month ?? 4,
});

const settingsOf = (record: OrgRecord) => ({
  name: record.name,
  base_currency: record.base_currency,
  time_zone: zoneOf(record),
  ...intlOf(record),
});

/** ED-86: the country, first day of the week and financial year of the mock session's organisation. */
export function currentOrganisationIntl(): ReturnType<typeof intlOf> {
  const org = currentOrganisation();
  const record = org ? all()[org.key] : undefined;
  return record
    ? intlOf(record)
    : { country: 'IN', first_day_of_week: 1, financial_year_start_month: 4 };
}

/** ED-84: the time zone of the organisation of the mock session (Asia/Kolkata when not known). */
export function currentOrganisationTimeZone(): string {
  const org = currentOrganisation();
  const record = org ? all()[org.key] : undefined;
  return record ? zoneOf(record) : DEFAULT_TIME_ZONE;
}

/** The name and currency `GET /v1/auth/me` shows (after a change through Settings or the guide). */
export function organisationOverride(key: string): ReturnType<typeof settingsOf> | undefined {
  const record = all()[key];
  return record ? settingsOf(record) : undefined;
}

const now = () => new Date().toISOString();

export const onboardingHandlers: HttpHandler[] = [
  http.get('/v1/onboarding', ({ request }) => {
    const guard = requireSession(request, { permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const org = currentOrganisation()!;
    return HttpResponse.json(recordOf(org).guide);
  }),

  http.post('/v1/onboarding/start', ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const record = recordOf(currentOrganisation()!);
    record.guide.status = 'open';
    record.guide.started_at ??= now();
    save();
    return HttpResponse.json(record.guide);
  }),

  http.post('/v1/onboarding/dismiss', ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const record = recordOf(currentOrganisation()!);
    if (record.guide.status === 'open') {
      record.guide.status = 'dismissed';
      record.guide.dismissed_at ??= now();
      save();
    }
    return HttpResponse.json(record.guide);
  }),

  http.put('/v1/onboarding/steps/:step', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const step = String(params.step) as StepKey;
    if (!STEPS.includes(step)) return problem(404, 'not-found', 'No such set-up step');
    const body = (await request.json().catch(() => null)) as { state?: unknown } | null;
    const state = body?.state as StepState | undefined;
    if (!state || !['done', 'skipped', 'pending'].includes(state)) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/state', message: 'Use done, skipped or pending.' }],
      });
    }
    const record = recordOf(currentOrganisation()!);
    const guide = record.guide;
    const current = guide.steps.find((s) => s.key === step)!;
    if (current.state !== state) {
      current.state = state;
      current.at = state === 'pending' ? null : now();
      guide.started_at ??= now();
      const finished = guide.steps.every((s) => s.state !== 'pending');
      if (finished) {
        guide.status = 'completed';
        guide.completed_at ??= now();
      } else if (guide.status === 'completed') {
        guide.status = 'open';
      }
      save();
    }
    return HttpResponse.json(guide);
  }),

  http.get('/v1/settings/organisation', ({ request }) => {
    const guard = requireSession(request, { permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const org = currentOrganisation()!;
    const record = recordOf(org);
    // [LOCALE] ED-87: the organisation's language and regional format
    return HttpResponse.json(
      { ...settingsOf(record), ...organisationRegional(org.key) },
      { headers: { etag: etagOf(record.version) } },
    );
  }),

  http.put('/v1/settings/organisation', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: PERMISSION });
    if (!guard.ok) return guard.response;
    const org = currentOrganisation()!;
    const record = recordOf(org);
    const stale = checkIfMatch(request, record.version);
    if (stale) return stale;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const currency = typeof body?.base_currency === 'string' ? body.base_currency : '';
    const errors: Array<{ pointer: string; message: string }> = [];
    if (!name || name.length > 200) {
      errors.push({ pointer: '/name', message: 'Enter a name of 1 to 200 characters.' });
    }
    if (!/^[A-Z]{3}$/.test(currency) || currency === 'ABC') {
      errors.push({
        pointer: '/base_currency',
        message: 'This is not a currency code we know (ISO 4217).',
      });
    }
    // ED-84: optional; left out = unchanged
    let zone = zoneOf(record);
    if (body?.time_zone !== undefined) {
      const normalised =
        typeof body.time_zone === 'string' ? normaliseTimeZone(body.time_zone) : null;
      if (!normalised) {
        errors.push({
          pointer: '/time_zone',
          message:
            'This is not a time zone we know: use an IANA name such as Asia/Kolkata or Europe/London.',
        });
      } else zone = normalised;
    }
    // [ORG-INTL] ED-86: optional; left out = unchanged
    const intl = intlOf(record);
    if (body?.country !== undefined) {
      if (typeof body.country === 'string' && isCountryCode(body.country))
        intl.country = body.country;
      else {
        errors.push({
          pointer: '/country',
          message: 'This is not a country code we know (ISO 3166-1 alpha-2).',
        });
      }
    }
    for (const [key, max] of [
      ['first_day_of_week', 7],
      ['financial_year_start_month', 12],
    ] as const) {
      const v = body?.[key];
      if (v === undefined) continue;
      if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max) intl[key] = v;
      else errors.push({ pointer: `/${key}`, message: `Too big or too small: 1 to ${max}.` });
    }
    // [LOCALE] ED-87: optional; left out = unchanged
    const regional = checkRegional(body ?? {}, false);
    errors.push(...regional.errors);
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const beforeRegional = organisationRegional(org.key);
    const nextRegional = {
      language: regional.language ?? beforeRegional.language,
      locale: regional.locale ?? beforeRegional.locale,
    };
    const regionalChanged =
      nextRegional.language !== beforeRegional.language ||
      nextRegional.locale !== beforeRegional.locale;
    const before = JSON.stringify(settingsOf(record));
    Object.assign(record, { name, base_currency: currency, time_zone: zone, ...intl });
    if (JSON.stringify(settingsOf(record)) !== before || regionalChanged) {
      record.version += 1;
      if (regionalChanged) setOrganisationRegional(org.key, nextRegional);
      save();
    }
    return HttpResponse.json(
      { ...settingsOf(record), ...nextRegional },
      { headers: { etag: etagOf(record.version) } },
    );
  }),
];

/** The organisation key of `me` (for the name and currency override). */
export function currentOrganisationKey(): string | undefined {
  return currentOrganisation()?.key;
}
