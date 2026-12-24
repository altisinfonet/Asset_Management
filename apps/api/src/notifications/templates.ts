import ar from './locales/ar.json' with { type: 'json' };
import bn from './locales/bn.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };

import { intlLocale } from '@assettracker/schemas';
import type { ChannelAlertType } from './channels/catalogue.js';
import type { NotificationType } from './types.js';
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import hi from './locales/hi.json' with { type: 'json' };

/**
 * Notification texts (M2-NOT-01): the in-app title and body of every type, from a message catalogue
 * per locale (English only for now; a language is one more catalogue in {@link CATALOGUES}, no code
 * change). The same title and body are the subject and the body of the email (mail template
 * `notification.message`), so the bell and the inbox never disagree. `{name}` placeholders are filled
 * from the variables a subscription describes (`subscriptions.ts`); a missing variable renders empty.
 *
 * Keys: `notification.<type>.title` and `notification.<type>.body`.
 */
export type Catalogue = Record<string, string>;

export const en: Catalogue = {
  'notification.attachment.infected.title': 'A file you uploaded was blocked',
  'notification.attachment.infected.body':
    '"{filename}" was removed because the virus scan found {signature}. Nothing was attached to your record.',

  'notification.asset.checked_out.title': '{asset} was checked out to you',
  'notification.asset.checked_out.body': '{asset} is now assigned to you. {due}',
  'notification.asset.checked_out.due': 'Expected back by {date}.',

  'notification.export.completed.title': 'Your export is ready',
  'notification.export.completed.body_one':
    '{filename} ({count} row) is ready to download. The file is removed after 24 hours.',
  'notification.export.completed.body_other':
    '{filename} ({count} rows) is ready to download. The file is removed after 24 hours.',

  'notification.data_export.ready.title': 'Your data export is ready',
  'notification.data_export.ready.body_one':
    "The export of all of {organisation}'s data ({size}) is ready. Download it from Settings > Data export; it is deleted after {count} day.",
  'notification.data_export.ready.body_other':
    "The export of all of {organisation}'s data ({size}) is ready. Download it from Settings > Data export; it is deleted after {count} days.",
  'notification.data_export.failed.title': 'Your data export could not be made',
  'notification.data_export.failed.body':
    "The export of all of {organisation}'s data failed: {reason} Try again from Settings > Data export.",

  'notification.consumable.low_stock.title': 'Low stock: {name}',
  'notification.consumable.low_stock.body': '{name} is at or below its reorder level. {detail}',
  'notification.consumable.low_stock.detail_one': '{count} left (minimum {minimum}).',
  'notification.consumable.low_stock.detail_other': '{count} left (minimum {minimum}).',

  'notification.accessory.low_stock.title': 'Low stock: {name}',
  'notification.accessory.low_stock.body': '{name} is at or below its minimum. {detail}',
  'notification.accessory.low_stock.detail_one': '{count} available (minimum {minimum}).',
  'notification.accessory.low_stock.detail_other': '{count} available (minimum {minimum}).',

  'notification.license.expiring.title': 'Licence expiring: {name}',
  'notification.license.expiring.body':
    '{name} ends on {date} ({when}). {seats} Renew it or plan the change.',
  'notification.license.expiring.seats_one': '{used} of {count} seat is in use.',
  'notification.license.expiring.seats_other': '{used} of {count} seats are in use.',
  'notification.asset.warranty_expiring.title': 'Warranty ending: {asset}',
  'notification.asset.warranty_expiring.body': 'The warranty of {asset} ends on {date} ({when}).',
  // {when} of the two expiry texts: how far away the end is
  'notification.when.today': 'today',
  'notification.when.tomorrow': 'tomorrow',
  'notification.when.in_days_one': 'in {count} day',
  'notification.when.in_days_other': 'in {count} days',

  'notification.asset_model.low_stock.title': 'Low stock: {name}',
  'notification.asset_model.low_stock.body': '{name} is at or below its minimum. {detail}',
  'notification.asset_model.low_stock.detail_one': '{count} in stock (minimum {minimum}).',
  'notification.asset_model.low_stock.detail_other': '{count} in stock (minimum {minimum}).',

  'notification.label.batch.failed.title': 'Your labels could not be rendered',
  'notification.label.batch.failed.body':
    'The batch of labels failed ({reason}). Nothing was printed; start the batch again.',

  'notification.label.batch.ready.title': 'Your labels are ready',
  'notification.label.batch.ready.body_one':
    'Your batch of {count} label is ready to print. The file is removed after it expires.',
  'notification.label.batch.ready.body_other':
    'Your batch of {count} labels is ready to print. The file is removed after it expires.',

  'notification.loan.overdue.title': 'Overdue: {asset}',
  'notification.loan.overdue.body_one':
    '{asset} was due back on {due_date} and is {count} day overdue. Borrower: {borrower}. {escalation}',
  'notification.loan.overdue.body_other':
    '{asset} was due back on {due_date} and is {count} days overdue. Borrower: {borrower}. {escalation}',
  'notification.loan.overdue.escalation.week':
    'It is more than a week overdue: please return it as soon as you can.',
  'notification.loan.overdue.escalation.two_weeks':
    'It is more than two weeks overdue: please return it now.',

  'notification.loan.due_soon.title': 'Due back soon: {asset}',
  'notification.loan.due_soon.body': '{asset} is due back on {due_date}.',

  'notification.webhook_endpoint.paused.title': 'Webhook paused: {url}',
  'notification.webhook_endpoint.paused.body_one':
    'Events could not be delivered to {url} ({count} failed attempt in a row; last error: {error}). Sending is paused. Fix the receiver, then resume it in Settings > Webhooks.',
  'notification.webhook_endpoint.paused.body_other':
    'Events could not be delivered to {url} ({count} failed attempts in a row; last error: {error}). Sending is paused. Fix the receiver, then resume it in Settings > Webhooks.',

  'notification.notification_channel.paused.title': 'Channel paused: {name}',
  'notification.notification_channel.paused.body_one':
    'Nothing could be posted to {name} ({count} failed attempt in a row). Posting is paused. Fix the link in Settings > Notifications, then resume the channel.',
  'notification.notification_channel.paused.body_other':
    'Nothing could be posted to {name} ({count} failed attempts in a row). Posting is paused. Fix the link in Settings > Notifications, then resume the channel.',

  'notification.plan.payment_failed.title': 'Payment of your {plan} plan failed',
  'notification.plan.payment_failed.body':
    'The card payment of the {plan} plan did not go through. The plan keeps working until {grace_ends_on}; after that the Free limits apply. Update the payment method in Razorpay (Settings > Plan and billing) or choose the plan again.',

  'notification.plan.audit_retention_reduced.title':
    'Your audit log will be kept for {months_text} from {purge_from}',
  'notification.plan.audit_retention_reduced.body':
    'The {plan} plan keeps the audit log for {months_text}. Entries older than that are deleted from {purge_from}. To keep them, upgrade in Settings > Plan and billing, or export the audit log (Settings > Audit log) before that day.',
  'notification.plan.audit_retention_reduced.months_one': '{count} month',
  'notification.plan.audit_retention_reduced.months_other': '{count} months',

  'notification.plan.storage_over_limit.title': 'Your organisation is over its file storage',
  'notification.plan.storage_over_limit.body':
    'Your organisation stores {used} of files and the {plan} plan includes {limit}. It has been over the limit since {date}. Nothing is deleted, but new files cannot be uploaded until you are back under the limit. To fix it, delete files you no longer need, or upgrade in Settings > Plan and billing. If your organisation stays over the limit for a long time, older files may be removed after advance warning. You can always download everything with Settings > Data export.{cleanup_note}',

  'notification.plan.storage_over_limit.cleanup_note':
    ' If it is still over the limit on {cleanup_date}, the oldest files are removed on that day, down to the limit; you are warned 30 and 7 days before.',
  'notification.plan.storage_cleanup_warning.title':
    'The oldest files of your organisation are removed on {date}',
  'notification.plan.storage_cleanup_warning.body':
    'Your organisation has been over the file storage of the {plan} plan ({limit}) since {since}. On {date} its oldest files are removed, oldest first, until it is back at the limit: {files}. Only the stored files go; their records and names stay, and nothing else is deleted. To keep them, delete files you no longer need or upgrade in Settings > Plan and billing before that day. A full data export has been started for you: download it in Settings > Data export (it is kept until 30 days after that day).',
  'notification.plan.storage_cleanup_warning.files_one': '{count} file ({size})',
  'notification.plan.storage_cleanup_warning.files_other': '{count} files ({size})',

  'notification.user.account_deleted.title': '{name} deleted their account',
  'notification.user.account_deleted.body_one':
    '{name} deleted their login account. Their personal data is erased on {erase_on}; until then they can cancel. {count} item is still checked out to them: the custody stays recorded under "Erased person". Check it in or transfer it.',
  'notification.user.account_deleted.body_other':
    '{name} deleted their login account. Their personal data is erased on {erase_on}; until then they can cancel. {count} items are still checked out to them: the custody stays recorded under "Erased person". Check them in or transfer them.',

  'notification.user.account_deletion_cancelled.title':
    '{name} cancelled the deletion of their account',
  'notification.user.account_deletion_cancelled.body':
    '{name} used the link in their mail to cancel the deletion of their login account. Their personal data will not be erased and the login is back as it was. If you disabled it meanwhile, it stays disabled. If you did not expect this, check the account in Settings > Users and roles.',

  'notification.support.session_started.title': 'Support session started by {operator}',
  'notification.support.session_started.body':
    '{operator} from the Axemtra team started a support session ({level}) with the support access your organisation granted. Reason: {reason}. It ends at {ends_at} at the latest. Everything they look at or do is in the audit log; you can revoke support access at any time in Settings > Support access.',
  // {level} of the support session: what the operator may do
  'notification.support.session_started.level.read_only': 'read-only',
  'notification.support.session_started.level.allow_changes': 'changes allowed',

  'notification.assignment.receipt_reported.title': 'Hand-over of {asset} reported as not right',
  'notification.assignment.receipt_reported.body': '{receiver} said it is not right. {comment}',

  'notification.import.completed.title': 'Import finished',
  'notification.import.completed.body':
    'The import of {filename} finished: {created} created, {updated} updated, {failed} rows with errors.',

  // M6-MOBL-03 (ED-95): the phone's push text: generic on purpose (no names, tags, places or amounts), one per type
  'push.body': 'Open Axemtra to see it.',
  'push.attachment.infected': 'A file you uploaded was blocked',
  'push.asset.checked_out': 'An asset was checked out to you',
  'push.assignment.receipt_reported': 'A hand-over was reported as not right',
  'push.export.completed': 'Your export is ready',
  'push.data_export.ready': 'Your data export is ready',
  'push.data_export.failed': 'Your data export could not be made',
  'push.consumable.low_stock': 'A consumable is low on stock',
  'push.accessory.low_stock': 'An accessory is low on stock',
  'push.asset_model.low_stock': 'A model is low on stock',
  'push.license.expiring': 'A licence ends soon',
  'push.asset.warranty_expiring': 'A warranty ends soon',
  'push.label.batch.failed': 'Your labels could not be rendered',
  'push.label.batch.ready': 'Your labels are ready',
  'push.loan.overdue': 'A loan is overdue',
  'push.loan.due_soon': 'A loan is due back soon',
  'push.webhook_endpoint.paused': 'A webhook was paused',
  'push.notification_channel.paused': 'A Slack or Teams channel was paused',
  'push.plan.payment_failed': 'A plan payment failed',
  'push.plan.audit_retention_reduced': 'The audit log will be kept for less time',
  'push.plan.storage_over_limit': 'Your organisation is over its file storage',
  'push.plan.storage_cleanup_warning': 'Files of your organisation will be removed',
  'push.user.account_deleted': 'A person deleted their account',
  'push.user.account_deletion_cancelled': 'A person cancelled the deletion of their account',
  'push.support.session_started': 'A support session started',
  'push.import.completed': 'Your import finished',

  'notification.digest.title_one': 'Your daily digest: {count} notification',
  'notification.digest.title_other': 'Your daily digest: {count} notifications',
  'notification.digest.body': 'Here is what happened since the last digest.',
  'notification.digest.more_one':
    '...and {count} more. Open the notification bell to see them all.',
  'notification.digest.more_other':
    '...and {count} more. Open the notification bell to see them all.',

  // V1.1-3 (ED-108): what a Slack or Teams channel is told: no person's name, file name or asset name (the tag only)
  'channel.loan.overdue': '{asset} overdue since {due_date}',
  'channel.attachment.infected': 'A file was blocked by the virus scan and removed',
  'channel.webhook_endpoint.paused': 'The webhook to {host} was paused after repeated failures',
  'channel.consumable.low_stock': '{name}: {quantity} left (minimum {minimum})',
  'channel.accessory.low_stock': '{name}: {quantity} left (minimum {minimum})',
  'channel.asset_model.low_stock': '{name}: {quantity} left (minimum {minimum})',
  'channel.license.expiring': 'Licence {name} ends on {date}',
  'channel.asset.warranty_expiring': 'Warranty of {asset} ends on {date}',
  'channel.summary.title_one': 'Axemtra morning summary: {count} alert',
  'channel.summary.title_other': 'Axemtra morning summary: {count} alerts',
  'channel.summary.more_one': '...and {count} more in Axemtra',
  'channel.summary.more_other': '...and {count} more in Axemtra',
  'channel.test': 'Axemtra is connected to this channel',
  'channel.open': 'Open in Axemtra',

  // 0.8.2: what a text says when the record no longer has the value (a deleted file, an unknown borrower)
  'notification.fallback.unknown': 'unknown',
  'notification.fallback.file': 'the file',
  'notification.fallback.virus': 'a virus',
  'notification.fallback.organisation': 'your organisation',
  'notification.fallback.export_error': 'An unexpected error occurred.',
  'notification.fallback.grace_end': 'the end of the grace period',
  'notification.fallback.notice_end': 'the end of the notice period',
};

export const CATALOGUES: Record<string, Catalogue> = { en, es, fr, hi, de, ar, bn };
export const DEFAULT_LOCALE = 'en';

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** The tag to hand to `Intl` for a recipient's regional format: through `intlLocale` (ED-106: Bengali keeps 0-9). */
function intlTag(locale: string | null | undefined): string {
  return locale && LOCALE.test(locale) ? intlLocale(locale) : DEFAULT_LOCALE;
}

function catalogueFor(locale: string | null | undefined): Catalogue {
  if (!locale || !LOCALE.test(locale)) return en;
  const tag = locale.toLowerCase();
  return CATALOGUES[tag] ?? CATALOGUES[tag.split('-')[0]!] ?? en;
}

export type Vars = Readonly<Record<string, string | number | undefined>>;

function fill(template: string, vars: Vars): string {
  return template
    .replace(/\{(\w+)\}/g, (_m, name: string) => {
      const value = vars[name];
      return value === undefined ? '' : String(value);
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export interface RenderedNotification {
  title: string;
  body: string;
}

/** The variables that hold a calendar day (`YYYY-MM-DD`): written the way the screens write dates. */
const DATE_VARS: readonly string[] = [
  'date',
  'due_date',
  'erase_on',
  'grace_ends_on',
  'purge_from',
];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A calendar day as the web app shows it (`Intl.DateTimeFormat` with `dateStyle: 'medium'`, so "Dec 17, 2026" in
 * English), in the recipient's locale (English when it has none or an unknown one). The day is a date without a
 * time, so it is formatted in UTC and never moves by a time zone.
 * (The web's catalogue is English only, `defaultI18nConfig.locale = 'en'`.)
 */
export function formatDay(day: string, locale: string | null | undefined): string {
  if (!ISO_DAY.test(day)) return day;
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  const tag = intlTag(locale);
  try {
    return new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  } catch {
    return new Intl.DateTimeFormat(DEFAULT_LOCALE, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      date,
    );
  }
}

/**
 * ED-87: a recipient's effective language (the catalogue) and regional format (how the days are written), or, as
 * before 0.8.0, one locale tag for both (the days then follow the sentence's language).
 */
export type Recipient = { language: string; locale: string } | string | null | undefined;

/** A number in a regional format ("1,234" in `en-IN`, "1.234" in `de-DE`), always with Latin digits. */
export function formatNumber(value: number, locale: string | null | undefined): string {
  const tag = intlTag(locale);
  try {
    return new Intl.NumberFormat(tag, { numberingSystem: 'latn' }).format(value);
  } catch {
    return new Intl.NumberFormat(DEFAULT_LOCALE).format(value);
  }
}

type ByteUnit = 'byte' | 'kilobyte' | 'megabyte' | 'gigabyte';

/** A value in a byte unit, written as the regional format writes it ("1.5 kB", "1,5 Mo"), like the web's `lib/bytes`. */
function byteUnit(value: number, unit: ByteUnit, locale: string, fractionDigits: number): string {
  const options: Intl.NumberFormatOptions = {
    style: 'unit',
    unit,
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: fractionDigits,
    numberingSystem: 'latn',
  };
  try {
    return new Intl.NumberFormat(intlTag(locale), options).format(value);
  } catch {
    return new Intl.NumberFormat(DEFAULT_LOCALE, options).format(value);
  }
}

/**
 * A file's size: decimal units (1 kB = 1000 bytes), one decimal under 10, as the web's `formatBytes` of the files
 * screens (B.60), in the recipient's regional format (0.8.2: "150 kB", "2,4 MB", "1,5 Go").
 */
export function fileSizeText(bytes: number, locale: string | null | undefined): string {
  const tag = locale ?? DEFAULT_LOCALE;
  const n = Math.max(0, bytes);
  if (n < 1000) return byteUnit(n, 'byte', tag, 0);
  const units: ByteUnit[] = ['kilobyte', 'megabyte', 'gigabyte'];
  let value = n;
  let unit = -1;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return byteUnit(value, units[unit]!, tag, value < 10 ? 1 : 0);
}

/**
 * A storage size as the plan pages say it (ED-81): binary units ("1 GB" = 1024^3 bytes), at most one decimal, as the
 * web's `storageSize`, in the recipient's regional format.
 */
export function storageText(bytes: number, locale: string | null | undefined): string {
  const tag = locale ?? DEFAULT_LOCALE;
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (bytes >= GB) return byteUnit(bytes / GB, 'gigabyte', tag, 1);
  if (bytes >= MB) return byteUnit(bytes / MB, 'megabyte', tag, 1);
  if (bytes >= KB) return byteUnit(bytes / KB, 'kilobyte', tag, 0);
  return byteUnit(Math.max(0, bytes), 'byte', tag, 0);
}

/** An instant with its time in UTC, in the regional format ("Dec 17, 2026, 14:30 UTC"), on the 24-hour clock. */
export function formatInstantUtc(iso: string, locale: string | null | undefined): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'UTC',
  };
  const tag = intlTag(locale);
  let text: string;
  try {
    text = new Intl.DateTimeFormat(tag, options).format(date);
  } catch {
    text = new Intl.DateTimeFormat(DEFAULT_LOCALE, options).format(date);
  }
  return `${text} UTC`;
}

/** How a recipient's texts are written: the catalogue, its language (plural rules) and the regional format. */
interface Writer {
  catalogue: Catalogue;
  language: string;
  locale: string;
}

/** A plain text of the catalogue (English when the catalogue lacks it). */
function phrase(w: Writer, key: string, vars: Vars = {}): string {
  return fill(w.catalogue[key] ?? en[key] ?? key, vars);
}

/**
 * The plural form of `base` for `count` (`base_one`, `base_other`...: the forms of the catalogue's language, CLDR
 * rules); `{count}` is filled with the number written in the regional format. A catalogue without the text falls
 * back to the English forms.
 */
function plural(w: Writer, base: string, count: number, vars: Vars = {}): string {
  const all = { ...vars, count: formatNumber(count, w.locale) };
  const own = `${base}_${new Intl.PluralRules(w.language).select(count)}`;
  const template =
    w.catalogue[own] ??
    w.catalogue[`${base}_other`] ??
    en[`${base}_${new Intl.PluralRules('en').select(count)}`] ??
    en[`${base}_other`] ??
    base;
  return fill(template, all);
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `{when}` of the expiry texts: "today", "tomorrow", "in 30 days". */
const whenPhrase = (w: Writer, vars: Vars): string | undefined => {
  const days = vars.days_left;
  if (!isNumber(days)) return undefined;
  if (days <= 0) return phrase(w, 'notification.when.today');
  if (days === 1) return phrase(w, 'notification.when.tomorrow');
  return plural(w, 'notification.when.in_days', days);
};

/** `{detail}` of a low-stock text: the quantity left and the minimum (`quantity`, `minimum`). */
const stockDetail =
  (type: string) =>
  (w: Writer, vars: Vars): string | undefined =>
    isNumber(vars.quantity) && isNumber(vars.minimum)
      ? plural(w, `notification.${type}.detail`, vars.quantity, {
          minimum: formatNumber(vars.minimum, w.locale),
        })
      : undefined;

/**
 * 0.8.1: the parts of a text that depend on a number or a day are rendered here, per recipient, from the raw values
 * the subscription gives (numbers, `YYYY-MM-DD` days), in the recipient's language and regional format; never as
 * English built in code. A variable given as text (a caller of before) is kept as it is.
 */
const DERIVED: Partial<
  Record<NotificationType, Record<string, (w: Writer, vars: Vars) => string | undefined>>
> = {
  'license.expiring': {
    when: whenPhrase,
    seats: (w, vars) =>
      isNumber(vars.seats_used) && isNumber(vars.seats_total)
        ? plural(w, 'notification.license.expiring.seats', vars.seats_total, {
            used: formatNumber(vars.seats_used, w.locale),
          })
        : undefined,
  },
  'asset.warranty_expiring': { when: whenPhrase },
  'asset.checked_out': {
    due: (w, vars) =>
      typeof vars.due_on === 'string' && ISO_DAY.test(vars.due_on)
        ? phrase(w, 'notification.asset.checked_out.due', {
            date: formatDay(vars.due_on, w.locale),
          })
        : undefined,
  },
  'consumable.low_stock': { detail: stockDetail('consumable.low_stock') },
  'accessory.low_stock': { detail: stockDetail('accessory.low_stock') },
  'asset_model.low_stock': { detail: stockDetail('asset_model.low_stock') },
  'loan.overdue': {
    escalation: (w, vars) => {
      const days = vars.days_overdue;
      if (!isNumber(days)) return undefined;
      if (days >= 14) return phrase(w, 'notification.loan.overdue.escalation.two_weeks');
      if (days >= 7) return phrase(w, 'notification.loan.overdue.escalation.week');
      return '';
    },
  },
  'plan.audit_retention_reduced': {
    months_text: (w, vars) =>
      isNumber(vars.months)
        ? plural(w, 'notification.plan.audit_retention_reduced.months', vars.months)
        : undefined,
  },
  // 0.8.2: sizes, the support session's level and end, in the recipient's words and format
  'data_export.ready': {
    size: (w, vars) =>
      isNumber(vars.size_bytes) ? fileSizeText(vars.size_bytes, w.locale) : undefined,
  },
  'plan.storage_over_limit': {
    // M6-TOPS-05 (ED-94): from month 11, with the clean-up switched on, the day it would run
    cleanup_note: (w, vars) =>
      typeof vars.cleanup_on === 'string' && ISO_DAY.test(vars.cleanup_on)
        ? phrase(w, 'notification.plan.storage_over_limit.cleanup_note', {
            cleanup_date: formatDay(vars.cleanup_on, w.locale),
          })
        : '',
    used: (w, vars) =>
      isNumber(vars.used_bytes) ? storageText(vars.used_bytes, w.locale) : undefined,
    limit: (w, vars) =>
      isNumber(vars.limit_bytes) ? storageText(vars.limit_bytes, w.locale) : undefined,
  },
  // M6-TOPS-05 (ED-94): the storage clean-up's warnings ({date} is the removal day, formatted as a date variable)
  'plan.storage_cleanup_warning': {
    since: (w, vars) =>
      typeof vars.since_day === 'string' && ISO_DAY.test(vars.since_day)
        ? formatDay(vars.since_day, w.locale)
        : undefined,
    limit: (w, vars) =>
      isNumber(vars.limit_bytes) ? storageText(vars.limit_bytes, w.locale) : undefined,
    files: (w, vars) =>
      isNumber(vars.files) && isNumber(vars.bytes)
        ? plural(w, 'notification.plan.storage_cleanup_warning.files', vars.files, {
            size: storageText(vars.bytes, w.locale),
          })
        : undefined,
  },
  'support.session_started': {
    level: (w, vars) =>
      vars.access === 'allow_changes' || vars.access === 'read_only'
        ? phrase(w, `notification.support.session_started.level.${vars.access}`)
        : undefined,
    ends_at: (w, vars) =>
      typeof vars.ends_at_iso === 'string'
        ? formatInstantUtc(vars.ends_at_iso, w.locale)
        : undefined,
  },
};

/**
 * 0.8.2: a title or body that depends on a number has plural forms (`..._one`, `..._other`, the six of Arabic), picked
 * by the named variable; the number is the text's `{count}`, written in the regional format.
 */
const PLURAL_BY: Partial<
  Record<NotificationType | 'digest', Partial<Record<'title' | 'body', string>>>
> = {
  'export.completed': { body: 'rows' },
  'data_export.ready': { body: 'days' },
  'label.batch.ready': { body: 'count' },
  'loan.overdue': { body: 'days_overdue' },
  'webhook_endpoint.paused': { body: 'failures' },
  'notification_channel.paused': { body: 'failures' },
  'user.account_deleted': { body: 'items' },
  digest: { title: 'count' },
};

/**
 * 0.8.2: the words for a value the record no longer has (a deleted file's name, an unknown borrower), in the
 * recipient's language; a subscription leaves such a variable out.
 */
const FALLBACKS: Partial<Record<NotificationType, Record<string, string>>> = {
  'attachment.infected': {
    filename: 'notification.fallback.file',
    signature: 'notification.fallback.virus',
  },
  'export.completed': { filename: 'notification.fallback.file' },
  'import.completed': { filename: 'notification.fallback.file' },
  'data_export.ready': { organisation: 'notification.fallback.organisation' },
  'data_export.failed': {
    organisation: 'notification.fallback.organisation',
    reason: 'notification.fallback.export_error',
  },
  'webhook_endpoint.paused': { error: 'notification.fallback.unknown' },
  'loan.overdue': { borrower: 'notification.fallback.unknown' },
  'assignment.receipt_reported': { receiver: 'notification.fallback.unknown' },
  'plan.payment_failed': { grace_ends_on: 'notification.fallback.grace_end' },
  'plan.audit_retention_reduced': { purge_from: 'notification.fallback.notice_end' },
};

/** The writer of a recipient: unknown languages fall back to English. */
function writerFor(recipient: Recipient): Writer {
  const language = typeof recipient === 'object' && recipient ? recipient.language : recipient;
  const catalogue = catalogueFor(language);
  // ED-87: the recipient's regional format; a bare tag: the sentence's language (English without a catalogue)
  const locale =
    typeof recipient === 'object' && recipient
      ? recipient.locale
      : catalogue === en
        ? DEFAULT_LOCALE
        : (language ?? DEFAULT_LOCALE);
  return {
    catalogue,
    language: catalogue === en ? DEFAULT_LOCALE : (language ?? DEFAULT_LOCALE).split('-')[0]!,
    locale,
  };
}

/** The numbers and calendar days among `vars`, written in the regional format. */
function formatVars(vars: Vars, locale: string): Record<string, string> {
  const formatted: Record<string, string> = {};
  for (const [name, value] of Object.entries(vars)) {
    if (isNumber(value)) formatted[name] = formatNumber(value, locale);
  }
  for (const name of DATE_VARS) {
    const value = vars[name];
    if (typeof value === 'string') formatted[name] = formatDay(value, locale);
  }
  return formatted;
}

/** The title and body of `type` for the recipient (unknown languages fall back to English). */
export function renderNotification(
  type: NotificationType | 'digest',
  recipient: Recipient,
  vars: Vars,
): RenderedNotification {
  const writer = writerFor(recipient);
  const { catalogue } = writer;
  const formatted = formatVars(vars, writer.locale);
  if (type !== 'digest') {
    for (const [name, derive] of Object.entries(DERIVED[type] ?? {})) {
      if (typeof vars[name] === 'string') continue; // given as text: kept
      const value = derive(writer, vars);
      if (value !== undefined) formatted[name] = value;
    }
    for (const [name, key] of Object.entries(FALLBACKS[type] ?? {})) {
      const value = formatted[name] ?? vars[name];
      if (value === undefined || value === '') formatted[name] = phrase(writer, key);
    }
  }
  const filled = { ...vars, ...formatted };
  const text = (part: 'title' | 'body') => {
    const key = `notification.${type}.${part}`;
    const by = PLURAL_BY[type]?.[part];
    if (by) {
      const n = vars[by];
      if (isNumber(n)) return plural(writer, key, n, filled);
      // not a number (a caller of before): the general form with the value as it came
      return fill(catalogue[`${key}_other`] ?? en[`${key}_other`] ?? key, {
        ...filled,
        count: n === undefined ? '' : String(n),
      });
    }
    return fill(catalogue[key] ?? en[key] ?? key, filled);
  };
  return { title: text('title').slice(0, 300), body: text('body').slice(0, 2000) };
}

/** A line of the digest footer ("...and 12 more"). */
export function renderMore(recipient: Recipient, count: number): string {
  return plural(writerFor(recipient), 'notification.digest.more', count);
}

/**
 * The push text of a type on the phone (M6-MOBL-03, ED-95), in the recipient's language: a generic title ("A loan is
 * overdue") and one generic line. Never the notification's own title or body, which name assets, people, files and
 * amounts: what a push says is shown on a locked screen and passes through Expo, Apple and Google.
 */
export function renderPush(
  type: NotificationType,
  recipient: Recipient,
): { title: string; body: string } {
  const language = typeof recipient === 'object' && recipient ? recipient.language : recipient;
  const catalogue = catalogueFor(language);
  const key = `push.${type}`;
  return {
    title: catalogue[key] ?? en[key] ?? 'Axemtra',
    body: catalogue['push.body'] ?? en['push.body']!,
  };
}

/**
 * The line of a team alert in Slack or Teams (V1.1-3, ED-108). No fallbacks: a missing variable renders empty, never
 * words that name someone.
 */
export function renderChannelLine(
  type: ChannelAlertType,
  recipient: Recipient,
  vars: Vars,
): string {
  const writer = writerFor(recipient);
  return phrase(writer, `channel.${type}`, { ...vars, ...formatVars(vars, writer.locale) });
}

/** A fixed text of a channel message; the two summary texts take the `count` their plural form follows. */
export function renderChannelPhrase(
  recipient: Recipient,
  key: 'channel.test' | 'channel.open' | 'channel.summary.title' | 'channel.summary.more',
  count?: number,
): string {
  const writer = writerFor(recipient);
  return count === undefined ? phrase(writer, key) : plural(writer, key, count);
}
