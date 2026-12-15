import type { components } from '@assettracker/api-client';
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  effectiveLanguage,
  effectiveLocale,
  normaliseLanguage,
  normaliseLocale,
} from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { problem } from './http';
import { audit, guard } from './operator-handlers';
import { onMockReset } from './state';

/**
 * ED-87 in the mock API: the languages the operator switched on (`GET /v1/languages`, the operator's
 * `GET`/`PATCH /v1/operator/languages`), each organisation's language and regional format and each person's own.
 * The mock organisations use `en-US` (the formats the mock screens and their tests were written with); a real
 * organisation from before 0.8.0 starts on `en-IN`.
 */
type OperatorLanguage = components['schemas']['OperatorLanguage'];

/** The mock organisations' regional format (the real default is en-IN). */
export const MOCK_ORGANISATION_LOCALE = 'en-US';

interface LanguageState {
  switches: Record<string, { available: boolean; beta: boolean; updated_at: string | null }>;
  organisations: Record<string, { language: string; locale: string }>;
  people: Record<string, { language: string | null; locale: string | null }>;
}

const seed = (): LanguageState => ({
  switches: Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      {
        available: l.code === DEFAULT_LANGUAGE,
        beta: l.code !== DEFAULT_LANGUAGE,
        updated_at: null,
      },
    ]),
  ),
  organisations: {},
  people: {},
});

const KEY = 'at-mock-languages';

function load(): LanguageState {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return raw ? (JSON.parse(raw) as LanguageState) : seed();
  } catch {
    return seed();
  }
}

let memory: LanguageState = load();
onMockReset(() => {
  memory = seed();
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // no storage
  }
});

/** Tests: switch a language on or off as the operator would. */
export function setMockLanguageAvailable(code: string, available: boolean): void {
  const current = memory.switches[code];
  if (current) memory.switches[code] = { ...current, available };
  save();
}

/** Kept across page loads of the mock app (like the other mock state). */
function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // no storage
  }
}

export function availableMockLanguages(): string[] {
  return LANGUAGES.map((l) => l.code).filter((c) => memory.switches[c]?.available);
}

export function organisationRegional(key: string | undefined): {
  language: string;
  locale: string;
} {
  return (
    (key ? memory.organisations[key] : undefined) ?? {
      language: DEFAULT_LANGUAGE,
      locale: MOCK_ORGANISATION_LOCALE,
    }
  );
}

export function setOrganisationRegional(
  key: string,
  next: { language: string; locale: string },
): void {
  memory.organisations[key] = next;
  save();
}

export function personalRegional(email: string): {
  language: string | null;
  locale: string | null;
} {
  return memory.people[email.toLowerCase()] ?? { language: null, locale: null };
}

/** `Me`'s ED-87 fields for a person of an organisation. */
export function meRegional(email: string, organisationKey: string | undefined) {
  const organisation = organisationRegional(organisationKey);
  const own = personalRegional(email);
  return {
    organisation,
    own,
    effective_language: effectiveLanguage(
      own.language,
      organisation.language,
      availableMockLanguages(),
    ),
    effective_locale: effectiveLocale(own.locale, organisation.locale),
  };
}

type FieldError = { pointer: string; message: string; code?: string };

/** Checks `language` / `locale` of a body (both optional; `null` allowed when `nullable`). */
export function checkRegional(
  body: Record<string, unknown>,
  nullable: boolean,
): { errors: FieldError[]; language?: string | null; locale?: string | null } {
  const errors: FieldError[] = [];
  const out: { language?: string | null; locale?: string | null } = {};
  if (body.language !== undefined) {
    if (body.language === null && nullable) out.language = null;
    else {
      const code = typeof body.language === 'string' ? normaliseLanguage(body.language) : null;
      if (!code) {
        errors.push({
          pointer: '/language',
          message: 'This is not a language of the app: use en, hi, es, fr, de or ar.',
        });
      } else if (!availableMockLanguages().includes(code)) {
        errors.push({
          pointer: '/language',
          code: 'language-not-available',
          message: 'This language is not available yet.',
        });
      } else out.language = code;
    }
  }
  if (body.locale !== undefined) {
    if (body.locale === null && nullable) out.locale = null;
    else {
      const tag = typeof body.locale === 'string' ? normaliseLocale(body.locale) : null;
      if (!tag) {
        errors.push({
          pointer: '/locale',
          message:
            'This is not a regional format we know: use one of the list, such as en-IN, en-GB or de-DE.',
        });
      } else out.locale = tag;
    }
  }
  return { errors, ...out };
}

export function setPersonalRegional(
  email: string,
  next: { language?: string | null; locale?: string | null },
): void {
  const current = personalRegional(email);
  memory.people[email.toLowerCase()] = {
    language: next.language === undefined ? current.language : next.language,
    locale: next.locale === undefined ? current.locale : next.locale,
  };
  save();
}

function view(code: string): OperatorLanguage {
  const info = LANGUAGES.find((l) => l.code === code)!;
  const s = memory.switches[code]!;
  return {
    code: info.code,
    name: info.name,
    english_name: info.english_name,
    dir: info.dir,
    default_locale: info.default_locale,
    available: s.available,
    beta: s.beta,
    updated_at: s.updated_at,
    updated_by: s.updated_at ? MOCK_OPERATOR.email : null,
  };
}

export const languageHandlers: HttpHandler[] = [
  http.get('/v1/languages', () =>
    HttpResponse.json({
      data: LANGUAGES.map((l) => {
        const { updated_at: _at, updated_by: _by, ...language } = view(l.code);
        return language;
      }),
    }),
  ),

  http.get('/v1/operator/languages', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json({ data: LANGUAGES.map((l) => view(l.code)) });
  }),

  http.patch('/v1/operator/languages/:code', async ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const code = String(params.code);
    if (!memory.switches[code]) return problem(404, 'not-found', 'Not found');
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (code === DEFAULT_LANGUAGE && (body.available === false || body.beta === true)) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [
          {
            pointer: body.available === false ? '/available' : '/beta',
            code: 'source-language',
            message:
              'English is the language every text is written in: it is always on and never beta.',
          },
        ],
      });
    }
    const current = memory.switches[code]!;
    const next = {
      available: typeof body.available === 'boolean' ? body.available : current.available,
      beta: typeof body.beta === 'boolean' ? body.beta : current.beta,
    };
    if (next.available !== current.available || next.beta !== current.beta) {
      audit('operator.language.updated', 'succeeded', null, {
        code,
        before: { available: current.available, beta: current.beta },
        after: next,
      });
      memory.switches[code] = { ...next, updated_at: new Date().toISOString() };
      save();
    }
    return HttpResponse.json(view(code));
  }),
];
