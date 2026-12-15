import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  type LanguageCode,
  type LanguageInfo,
  effectiveLanguage,
  effectiveLocale,
  normaliseLanguage,
  normaliseLocale,
} from '@assettracker/schemas';
import type { Tx } from '../tenancy/index.js';

/**
 * Languages and regional formats on the server (ED-86, plan decision 37). The six languages and their names are the
 * shared list of `@assettracker/schemas`; whether the operator switched each on (`available`) and marks it `beta` is
 * `identity.platform_language` (migration 0830), readable by the runtime role (api, worker, scheduler) and the
 * operator's. English is always available. A language that is not available is never offered and never used: a
 * person's or an organisation's choice of it falls back (own, organisation, English).
 */

export interface LanguageState {
  code: string;
  available: boolean;
  beta: boolean;
  updated_at: Date;
  updated_by: string | null;
}

/** The switches of every language (the rows of 0830; a missing row = off). */
export async function languageStates(trx: Tx): Promise<Map<string, LanguageState>> {
  const rows = await trx.platform_language.findMany();
  return new Map(rows.map((r) => [r.code, r]));
}

/** The codes of the languages the operator switched on, in the order of the list (English always). */
export async function availableLanguages(trx: Tx): Promise<LanguageCode[]> {
  const states = await languageStates(trx);
  return LANGUAGES.map((l) => l.code).filter(
    (code) => code === DEFAULT_LANGUAGE || states.get(code)?.available === true,
  );
}

/** A language as the API answers it (`Language`). */
export function languageDto(info: LanguageInfo, state: LanguageState | undefined) {
  const available = info.code === DEFAULT_LANGUAGE || state?.available === true;
  return {
    code: info.code,
    name: info.name,
    english_name: info.english_name,
    dir: info.dir,
    default_locale: info.default_locale,
    available,
    // English is the source language: never beta
    beta: info.code === DEFAULT_LANGUAGE ? false : (state?.beta ?? true),
  };
}

/** Every language with its switches (`GET /v1/languages`, the operator console). */
export async function languageList(trx: Tx) {
  const states = await languageStates(trx);
  return LANGUAGES.map((l) => languageDto(l as LanguageInfo, states.get(l.code)));
}

/** What a person reads and how numbers are written for them: their own choices, else the organisation's. */
export interface Regional {
  language: LanguageCode;
  locale: string;
}

/** The effective language and regional format from the stored choices (null = the organisation's). */
export function regionalOf(
  own: { language?: string | null; locale?: string | null } | null | undefined,
  organisation: { language?: string | null; locale?: string | null } | null | undefined,
  available: readonly string[],
): Regional {
  return {
    language: effectiveLanguage(own?.language, organisation?.language, available),
    locale: effectiveLocale(own?.locale, organisation?.locale),
  };
}

/**
 * The effective language and regional format of a mail's recipient (ED-86), in the caller's tenant transaction: the
 * login's own choices (found by its email, as the time zone of ED-84), else the organisation's, else English and
 * `en-IN`. An address without a login (a borrower) gets the organisation's.
 */
export async function recipientRegional(
  trx: Tx,
  who: { userId?: string | null; email?: string | null },
): Promise<Regional> {
  const tenant = await trx.tenant.findFirst({ select: { language: true, locale: true } });
  let own: { language: string | null; locale: string | null } | undefined;
  if (who.userId) {
    own =
      (await trx.user_account.findFirst({
        where: { id: who.userId },
        select: { language: true, locale: true },
      })) ?? undefined;
  } else if (who.email) {
    [own] = await trx.$queryRaw<Array<{ language: string | null; locale: string | null }>>`
      select language, locale from app.user_account
       where lower(email) = lower(${who.email}) and archived_at is null
       order by created_at limit 1`;
  }
  return regionalOf(own, tenant, await availableLanguages(trx));
}

/** The organisation's own language and regional format (a mail to no person, an invoice). */
export async function organisationRegional(trx: Tx): Promise<Regional> {
  return recipientRegional(trx, {});
}

/** Validation helpers for request bodies: a language of the list that is available, a regional format of the list. */
export const isLanguage = (v: string): boolean => normaliseLanguage(v) !== null;
export const isRegionalFormat = (v: string): boolean => normaliseLocale(v) !== null;
