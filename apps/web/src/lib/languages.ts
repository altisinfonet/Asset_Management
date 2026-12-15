import type { components } from '@assettracker/api-client';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_LOCALE,
  LANGUAGES,
  REGIONAL_FORMATS,
  effectiveLanguage,
  languageInfo,
  normaliseLanguage,
  normaliseLocale,
  regionalDefaults,
  regionalFormatSample,
} from '@assettracker/schemas';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext, useEffect, useState } from 'react';
import { getApi } from '@/lib/api';
import type { Me } from '@/lib/auth/types';

/**
 * Languages and regional formats on the web (ED-87). The signed-in person's effective language and regional format
 * come from `Me` (`effective_language`, `effective_locale`); before sign-in, the language chosen on the sign-in page
 * (remembered in this browser), else the browser's own, if the operator switched it on (`GET /v1/languages`).
 */
export type Language = components['schemas']['Language'];

export const LANGUAGES_KEY = ['languages'] as const;

export const languagesApi = {
  async list(): Promise<Language[]> {
    const { data } = await getApi().http.GET('/v1/languages');
    return (data as { data: Language[] }).data;
  },
};

/** What the server offers; English alone (always available) while it is not known or cannot be read. */
const FALLBACK: Language[] = LANGUAGES.map((l) => ({
  code: l.code,
  name: l.name,
  english_name: l.english_name,
  dir: l.dir,
  default_locale: l.default_locale,
  available: l.code === DEFAULT_LANGUAGE,
  beta: false,
}));

/** For a screen rendered without the app's query cache (an isolated test): a cache of its own. */
let standalone: QueryClient | undefined;

export function useLanguages(enabled = true) {
  const provided = useContext(QueryClientContext);
  standalone ??= provided ? undefined : new QueryClient();
  const query = useQuery(
    {
      queryKey: LANGUAGES_KEY,
      queryFn: () => languagesApi.list(),
      staleTime: 5 * 60_000,
      retry: false,
      enabled,
    },
    provided ?? standalone,
  );
  return query.data ?? FALLBACK;
}

/** The languages a picker offers: switched on by the operator. */
export function offeredLanguages(languages: readonly Language[]): Language[] {
  return languages.filter((l) => l.available);
}

/** The language's own name, with "(beta)" while its translation is not reviewed. */
export function languageLabel(language: Language, beta: string): string {
  return language.beta ? `${language.name} (${beta})` : language.name;
}

// ------------------------------------------------------------------------- before sign-in (anonymous pages)

const STORAGE_KEY = 'assettracker.language';

/** The language chosen on the sign-in or sign-up page in this browser (null when none or storage is blocked). */
export function storedLanguage(): string | null {
  try {
    return normaliseLanguage(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeLanguage(code: string | null): void {
  try {
    if (code) window.localStorage.setItem(STORAGE_KEY, code);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // private window or blocked storage: the choice lasts for this page only
  }
}

function browserTags(): string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? [...navigator.languages] : [navigator.language];
}

/**
 * The language and regional format of a visitor who is not signed in: the language they chose here, else their
 * browser's, if it is switched on (else English); the browser's regional format when it is one of the list.
 */
export function anonymousRegional(
  languages: readonly Language[],
  chosen: string | null,
): { language: string; locale: string } {
  const available = offeredLanguages(languages).map((l) => l.code);
  const browser = regionalDefaults(browserTags(), available);
  return {
    language: effectiveLanguage(chosen, browser.language, available),
    locale: browser.locale,
  };
}

/** The anonymous pages' language, kept in step with the choice made on any of them (an event in this tab). */
export function useAnonymousRegional(enabled = true): {
  language: string;
  locale: string;
  choose: (code: string) => void;
} {
  const languages = useLanguages(enabled);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    // read after mount: the static export renders without a window
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the stored choice is only readable in the browser
    setChosen(storedLanguage());
    const onChange = () => setChosen(storedLanguage());
    window.addEventListener(LANGUAGE_EVENT, onChange);
    return () => window.removeEventListener(LANGUAGE_EVENT, onChange);
  }, []);
  return {
    ...anonymousRegional(languages, chosen),
    choose: (code) => {
      storeLanguage(code);
      window.dispatchEvent(new Event(LANGUAGE_EVENT));
    },
  };
}

const LANGUAGE_EVENT = 'assettracker:language';

// ------------------------------------------------------------------------------------------- the session

/** The session's language and regional format (`Me`); ED-87 fields may be missing from an older server. */
export function sessionRegional(me: Pick<Me, 'tenant' | 'user'> & Partial<Me>) {
  const tenant = me.tenant as Me['tenant'] & { language?: string; locale?: string };
  return {
    organisationLanguage: normaliseLanguage(tenant.language) ?? DEFAULT_LANGUAGE,
    organisationLocale: normaliseLocale(tenant.locale) ?? DEFAULT_LOCALE,
    personalLanguage: normaliseLanguage((me.user as { language?: string | null }).language),
    personalLocale: normaliseLocale(me.user.locale),
    language: normaliseLanguage(me.effective_language) ?? DEFAULT_LANGUAGE,
    locale: normaliseLocale(me.effective_locale) ?? DEFAULT_LOCALE,
  };
}

// ------------------------------------------------------------------------------------- regional formats

export interface RegionalFormatOption {
  value: string;
  label: string;
  /** `15/12/2026 · 1,234.50` */
  sample: string;
}

/** Every regional format, named in `displayLanguage` ("English (India)"), sorted by that name. */
export function regionalFormatOptions(displayLanguage: string): RegionalFormatOption[] {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([displayLanguage], {
      type: 'language',
      languageDisplay: 'standard',
    });
  } catch {
    names = null;
  }
  return REGIONAL_FORMATS.map((tag) => {
    const sample = regionalFormatSample(tag);
    return {
      value: tag,
      label: regionalFormatName(tag, names),
      sample: `${sample.date} · ${sample.number}`,
    };
  }).sort((a, b) => a.label.localeCompare(b.label, displayLanguage));
}

function regionalFormatName(tag: string, names: Intl.DisplayNames | null): string {
  const label = names?.of(tag);
  return label && label !== tag ? label : tag;
}

/** One format's name ("German (Germany)") in `displayLanguage`. */
export function regionalFormatLabel(tag: string, displayLanguage: string): string {
  try {
    return regionalFormatName(
      tag,
      new Intl.DisplayNames([displayLanguage], { type: 'language', languageDisplay: 'standard' }),
    );
  } catch {
    return tag;
  }
}

/**
 * One format's short name ("English (US)", "Englisch (USA)") in `displayLanguage`, for a label that must fit a
 * control: the region in its short form where CLDR has one, else as `regionalFormatLabel`.
 */
export function regionalFormatShortLabel(tag: string, displayLanguage: string): string {
  try {
    return regionalFormatName(
      tag,
      new Intl.DisplayNames([displayLanguage], {
        type: 'language',
        languageDisplay: 'standard',
        style: 'short',
      }),
    );
  } catch {
    return regionalFormatLabel(tag, displayLanguage);
  }
}

export { languageInfo };
