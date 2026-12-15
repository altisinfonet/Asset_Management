import { accountMessages } from './account';
import { appMessages } from './app';
import { assetsMessages } from './assets';
import { authMessages } from './auth';
import { commonMessages } from './common';
import { custodyMessages } from './custody';
import { helpMessages } from './help';
import { homeMessages } from './home';
import { licencesMessages } from './licences';
import { loansMessages } from './loans';
import { photosMessages } from './photos';
import { problemsMessages } from './problems';
import { queueMessages } from './queue';
import { repairsMessages } from './repairs';
import { scanMessages } from './scan';
import { stocktakesMessages } from './stocktakes';
import { uiMessages } from './ui';

/**
 * The phone's English catalogue (the source language). Every text the app shows lives in one of the area files
 * imported here, each under its own top-level key (`scan.*`, `custody.*`), the same layout as the web
 * (apps/web/src/i18n/messages). Keys are addressed with dotted paths (`t('scan.title')`); a key with `_one` /
 * `_other` suffixes is pluralised by `count` (`t('queue.waiting', { count: 3 })`); placeholders use `{name}`.
 * The guide for translators: docs/engineering/translations-mobile.md.
 */
export const en = {
  ...commonMessages,
  ...appMessages,
  ...authMessages,
  ...accountMessages,
  ...homeMessages,
  ...helpMessages,
  ...queueMessages,
  ...problemsMessages,
  ...uiMessages,
  ...scanMessages,
  ...assetsMessages,
  ...repairsMessages,
  ...custodyMessages,
  ...photosMessages,
  ...stocktakesMessages,
  ...loansMessages,
  ...licencesMessages,
} as const;

export type Messages = typeof en;

type Join<K extends string, P extends string> = `${K}.${P}`;

/** Dotted paths of every string leaf of a catalogue. */
export type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : Join<K, Paths<T[K]>>;
}[keyof T & string];

export type MessageKey = Paths<Messages>;
/** Plural keys (`x_one` / `x_other`, and `_zero`, `_two`, `_few`, `_many`) are addressed by the base name. */
export type PluralBase<K extends string> = K extends
  | `${infer B}_zero`
  | `${infer B}_one`
  | `${infer B}_two`
  | `${infer B}_few`
  | `${infer B}_many`
  | `${infer B}_other`
  ? B
  : K;
export type TranslationKey = PluralBase<MessageKey>;

/** A translation: the English shape with every text optional (a missing text falls back to English). */
export type Catalogue<T = Messages> = {
  [K in keyof T]?: T[K] extends string ? string : Catalogue<T[K]>;
};
