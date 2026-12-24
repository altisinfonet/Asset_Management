'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { languageDirection } from '@assettracker/schemas';
import { loadCatalogue, type Catalogue } from './catalogues';
import { en } from './messages/en';
import { createTranslator, type I18nConfig, type Translator } from './translator';

export type { TranslationKey } from './messages/en';
export type { I18nConfig, Translator, TranslationValues } from './translator';
export { createTranslator } from './translator';

// Works without a provider (components and tests fall back to the English defaults).
const I18nContext = createContext<Translator>(createTranslator());

/**
 * ED-87: the language (texts) and the regional format (`locale`: dates and numbers) of everything below. A language
 * other than English loads its catalogue on demand; until it is there, and for any key it lacks, English shows.
 */
export function I18nProvider({
  children,
  ...config
}: Partial<I18nConfig> & { children: ReactNode }) {
  const { locale, language, timeZone, currency } = config;
  const [loaded, setLoaded] = useState<{ language: string; messages: Catalogue } | null>(null);
  useEffect(() => {
    let live = true;
    void loadCatalogue(language).then((messages) => {
      if (live) setLoaded(messages && language ? { language, messages } : null);
    });
    return () => {
      live = false;
    };
  }, [language]);
  const messages = loaded && loaded.language === language ? loaded.messages : en;
  const value = useMemo(
    () => createTranslator({ locale, language, timeZone, currency }, messages),
    [locale, language, timeZone, currency, messages],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * ED-87: `<html lang dir>` of the page follow the language shown (`dir="rtl"` for Arabic: the layout mirrors, step 3).
 * The static export ships `lang="en"`; this sets it once the language is known.
 */
export function DocumentLanguage({
  language,
  pinned = false,
}: {
  language: string;
  /** Also put it back when another `DocumentLanguage` above changes it later. */
  pinned?: boolean;
}) {
  useEffect(() => {
    const root = document.documentElement;
    const dir = languageDirection(language);
    const apply = () => {
      if (root.lang !== language) root.lang = language;
      if (root.dir !== dir) root.dir = dir;
    };
    apply();
    if (!pinned) return;
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ['lang', 'dir'] });
    return () => observer.disconnect();
  }, [language, pinned]);
  return null;
}

/**
 * Step 3: the page's direction (`<html dir>`, set by `DocumentLanguage`), for the few things above the session's
 * Radix `DirectionProvider` (the toasts' swipe). Below it, use Radix's `useDirection()`.
 */
export function useDocumentDirection(): 'ltr' | 'rtl' {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr');
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDir(root.dir === 'rtl' ? 'rtl' : 'ltr');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['dir'] });
    return () => observer.disconnect();
  }, []);
  return dir;
}

export function useI18n(): Translator {
  return useContext(I18nContext);
}

export function useT(): Translator['t'] {
  return useContext(I18nContext).t;
}
