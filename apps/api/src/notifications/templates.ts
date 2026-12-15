import de from './locales/de.json' with { type: 'json' };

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

  'notification.export.completed.title': 'Your export is ready',
  'notification.export.completed.body':
    '{filename} ({rows} rows) is ready to download. The file is removed after 24 hours.',

  'notification.data_export.ready.title': 'Your data export is ready',
  'notification.data_export.ready.body':
    "The export of all of {organisation}'s data ({size}) is ready. Download it from Settings > Data export; it is deleted after {days} days.",
  'notification.data_export.failed.title': 'Your data export could not be made',
  'notification.data_export.failed.body':
    "The export of all of {organisation}'s data failed: {reason} Try again from Settings > Data export.",

  'notification.consumable.low_stock.title': 'Low stock: {name}',
  'notification.consumable.low_stock.body': '{name} is at or below its reorder level. {detail}',

  'notification.accessory.low_stock.title': 'Low stock: {name}',
  'notification.accessory.low_stock.body': '{name} is at or below its minimum. {detail}',

  'notification.license.expiring.title': 'Licence expiring: {name}',
  'notification.license.expiring.body':
    '{name} ends on {date} ({when}). {seats} Renew it or plan the change.',
  'notification.asset.warranty_expiring.title': 'Warranty ending: {asset}',
  'notification.asset.warranty_expiring.body': 'The warranty of {asset} ends on {date} ({when}).',

  'notification.asset_model.low_stock.title': 'Low stock: {name}',
  'notification.asset_model.low_stock.body': '{name} is at or below its minimum. {detail}',

  'notification.label.batch.failed.title': 'Your labels could not be rendered',
  'notification.label.batch.failed.body':
    'The batch of labels failed ({reason}). Nothing was printed; start the batch again.',

  'notification.label.batch.ready.title': 'Your labels are ready',
  'notification.label.batch.ready.body':
    'Your batch of {count} label(s) is ready to print. The file is removed after it expires.',

  'notification.loan.overdue.title': 'Overdue: {asset}',
  'notification.loan.overdue.body':
    '{asset} was due back on {due_date} and is {days_overdue} day(s) overdue. Borrower: {borrower}. {escalation}',

  'notification.loan.due_soon.title': 'Due back soon: {asset}',
  'notification.loan.due_soon.body': '{asset} is due back on {due_date}.',

  'notification.webhook_endpoint.paused.title': 'Webhook paused: {url}',
  'notification.webhook_endpoint.paused.body':
    'Events could not be delivered to {url} ({failures} failed attempts in a row; last error: {error}). Sending is paused. Fix the receiver, then resume it in Settings > Webhooks.',

  'notification.plan.payment_failed.title': 'Payment of your {plan} plan failed',
  'notification.plan.payment_failed.body':
    'The card payment of the {plan} plan did not go through. The plan keeps working until {grace_ends_on}; after that the Free limits apply. Update the payment method in Razorpay (Settings > Plan and billing) or choose the plan again.',

  'notification.plan.audit_retention_reduced.title':
    'Your audit log will be kept for {months_text} from {purge_from}',
  'notification.plan.audit_retention_reduced.body':
    'The {plan} plan keeps the audit log for {months_text}. Entries older than that are deleted from {purge_from}. To keep them, upgrade in Settings > Plan and billing, or export the audit log (Settings > Audit log) before that day.',

  'notification.plan.storage_over_limit.title': 'Your organisation is over its file storage',
  'notification.plan.storage_over_limit.body':
    'Your organisation stores {used} of files and the {plan} plan includes {limit}. It has been over the limit since {date}. Nothing is deleted, but new files cannot be uploaded until you are back under the limit. To fix it, delete files you no longer need, or upgrade in Settings > Plan and billing. If your organisation stays over the limit for a long time, older files may be removed after advance warning. You can always download everything with Settings > Data export.',

  'notification.user.account_deleted.title': '{name} deleted their account',
  'notification.user.account_deleted.body':
    '{name} deleted their login account. Their personal data is erased on {erase_on}; until then they can cancel. {items} item(s) are still checked out to them: the custody stays recorded under "Erased person". Check them in or transfer them.',

  'notification.support.session_started.title': 'Support session started by {operator}',
  'notification.support.session_started.body':
    '{operator} from the Asset Tracker team started a support session ({level}) with the support access your organisation granted. Reason: {reason}. It ends at {ends_at} at the latest. Everything they look at or do is in the audit log; you can revoke support access at any time in Settings > Support access.',

  'notification.import.completed.title': 'Import finished',
  'notification.import.completed.body':
    'The import of {filename} finished: {created} created, {updated} updated, {failed} rows with errors.',

  'notification.digest.title': 'Your daily digest: {count} notification(s)',
  'notification.digest.body': 'Here is what happened since the last digest.',
  'notification.digest.more': '...and {count} more. Open the notification bell to see them all.',
};

export const CATALOGUES: Record<string, Catalogue> = { en, es, fr, hi, de };
export const DEFAULT_LOCALE = 'en';

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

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
const DATE_VARS: readonly string[] = ['date', 'due_date', 'erase_on'];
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
  const tag = locale && LOCALE.test(locale) ? locale : DEFAULT_LOCALE;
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

/** The title and body of `type` for the recipient (unknown languages fall back to English). */
export function renderNotification(
  type: NotificationType | 'digest',
  recipient: Recipient,
  vars: Vars,
): RenderedNotification {
  const language = typeof recipient === 'object' && recipient ? recipient.language : recipient;
  const catalogue = catalogueFor(language);
  const days: Record<string, string> = {};
  for (const name of DATE_VARS) {
    const value = vars[name];
    if (typeof value !== 'string') continue;
    // ED-87: the recipient's regional format; a bare tag: the sentence's language (English without a catalogue)
    days[name] =
      typeof recipient === 'object' && recipient
        ? formatDay(value, recipient.locale)
        : formatDay(value, catalogue === en ? DEFAULT_LOCALE : language);
  }
  const filled = { ...vars, ...days };
  const text = (part: 'title' | 'body') => {
    const key = `notification.${type}.${part}`;
    return fill(catalogue[key] ?? en[key] ?? key, filled);
  };
  return { title: text('title').slice(0, 300), body: text('body').slice(0, 2000) };
}

/** A line of the digest footer ("...and 12 more"). */
export function renderMore(recipient: Recipient, count: number): string {
  const catalogue = catalogueFor(
    typeof recipient === 'object' && recipient ? recipient.language : recipient,
  );
  return fill(catalogue['notification.digest.more'] ?? en['notification.digest.more']!, { count });
}
