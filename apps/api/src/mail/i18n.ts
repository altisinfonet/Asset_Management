import fr from './locales/fr.json' with { type: 'json' };

import hi from './locales/hi.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import ar from './locales/ar.json' with { type: 'json' };
import bn from './locales/bn.json' with { type: 'json' };

/**
 * Message catalogues for transactional mail (M1-PLAT-09). English only in M1, but the mechanism is
 * the final one: a catalogue per locale, keys looked up with fallback locale -> language -> `en`,
 * `{name}` placeholders. Adding a language is a new catalogue object plus an entry in
 * {@link CATALOGUES}; no template code changes.
 */
import es from './locales/es.json' with { type: 'json' };

export type Catalogue = Record<string, string>;

export const en: Catalogue = {
  'common.greeting': 'Hello,',
  'common.greeting.named': 'Hello {name},',
  'common.ignore': 'If you did not expect this email, you can safely ignore it.',
  'common.footer': 'Sent by {product}. This is an automated message, please do not reply.',
  'common.button.fallback': 'If the button does not work, copy this link into your browser:',

  'auth.invitation.subject': 'You are invited to join {tenantName} on {product}',
  'auth.invitation.preheader': 'Accept your invitation to {tenantName}.',
  'auth.invitation.intro': '{inviterName} has invited you to join {tenantName} on {product}.',
  'auth.invitation.intro.anonymous': 'You have been invited to join {tenantName} on {product}.',
  'auth.invitation.expires': 'This invitation expires on {expiresAt}.',
  'auth.invitation.cta': 'Accept invitation',
  // 0.8.6 (lawyer brief F-6): {terms} and {privacy} are the links to the two texts on the website
  'auth.invitation.legal':
    'When you accept the invitation, you agree to the {terms} and the {privacy}.',
  'auth.invitation.legal.terms': 'Terms of Service',
  'auth.invitation.legal.privacy': 'Privacy policy',

  'auth.password-reset.subject': 'Reset your {product} password',
  'auth.password-reset.preheader': 'Use this link to choose a new password.',
  'auth.password-reset.intro':
    'We received a request to reset the password of your {product} account.',
  'auth.password-reset.expires':
    'This link is valid for {expiresInMinutes} minutes and can be used once.',
  'auth.password-reset.cta': 'Choose a new password',
  'auth.password-reset.ignore':
    'If you did not request a reset, no action is needed: your password has not changed.',

  'auth.mfa-enabled.subject': 'Two-factor authentication is now on for your {product} account',
  'auth.mfa-enabled.preheader': 'A second sign-in step was added to your account.',
  'auth.mfa-enabled.intro':
    'Two-factor authentication ({method}) was turned on for your {product} account.',
  'auth.mfa-enabled.intro.at':
    'Two-factor authentication ({method}) was turned on for your {product} account on {occurredAt}.',
  'auth.mfa-enabled.warning':
    'If this was not you, someone else knows your password and has set up two-step verification for your account. Act now: ask an administrator of your organisation to reset your two-step verification, then use "Forgot password?" on the sign-in page to set a new password, sign in and set up two-step verification again yourself. Your account was signed out everywhere else when this was turned on.',
  'auth.mfa-enabled.cta': 'Review security settings',
  'auth.mfa-enabled.method.totp': 'authenticator app',
  'auth.mfa-enabled.method.passkey': 'passkey',

  'notification.message.cta': 'Open {product}',

  'auth.new-login.subject': 'New sign-in to your {product} account',
  'auth.new-login.preheader': 'We noticed a sign-in from a new device or location.',
  'auth.new-login.intro':
    'Your {product} account was just signed in to from a device we have not seen before.',
  'auth.new-login.detail.time': 'Time: {occurredAt}',
  'auth.new-login.detail.ip': 'IP address: {ip}',
  'auth.new-login.detail.device': 'Device: {userAgent}',
  'auth.new-login.detail.location': 'Approximate location: {location}',
  'auth.new-login.warning':
    'If this was you, no action is needed. If not, change your password and review your active sessions.',
  'auth.new-login.device.browser-on-os': '{browser} on {os}',
  'auth.new-login.cta.not-me': "This wasn't me: secure my account",

  'auth.account-deletion.subject': 'Your {product} account in {tenantName} is being deleted',
  'auth.account-deletion.preheader': 'Your personal data will be erased on {eraseOn}.',
  'auth.account-deletion.intro':
    'You asked us to delete your {product} account in {tenantName}. It is switched off: you are signed out on every device and can no longer sign in.',
  'auth.account-deletion.intro.administrator':
    'An administrator of {tenantName} deleted your {product} account there. It is switched off: you are signed out on every device and can no longer sign in.',
  'auth.account-deletion.erased':
    'On {eraseOn} your name, email address, phone number and other personal details are erased from {tenantName}.',
  'auth.account-deletion.kept':
    'The records of the organisation stay, without your details: which assets you had and when, and the audit log, show "Erased person".',
  'auth.account-deletion.cancel':
    'Changed your mind? Cancel the deletion before {eraseOn} and sign in again as before.',
  'auth.account-deletion.cta': 'Cancel the deletion',
  'auth.account-deletion.ask-administrator':
    'If this is a mistake, ask an administrator of {tenantName} before {eraseOn}.',

  'auth.account-deletion-confirm.subject':
    'Confirm deleting your {product} account in {tenantName}',
  'auth.account-deletion-confirm.preheader': 'Nothing changes in {tenantName} until you confirm.',
  'auth.account-deletion-confirm.intro':
    'You asked to delete all your {product} accounts with this email address. Confirm that your account in {tenantName} should be deleted too.',
  'auth.account-deletion-confirm.cta': 'Delete my account in {tenantName}',
  'auth.account-deletion-confirm.expires':
    'This link works until {expiresAt} and can be used once.',
  'auth.account-deletion-confirm.ignore':
    'If you did not ask for this, ignore this email: your account in {tenantName} stays as it is.',

  // V1.1-6 (ED-109): the receiver's confirmation of a hand-over, by an e-mailed one-time link
  'custody.receipt-request.subject': 'Please confirm you received {asset}',
  'custody.receipt-request.intro':
    '{handedOverBy} gave you {asset} on {handedOverOn}. Please confirm you received it.',
  'custody.receipt-request.cta': 'Open',
  'custody.receipt-request.note':
    'Opening the link changes nothing: you answer on the page. The link works once, until {expiresOn}.',
  'custody.receipt-request.footer': 'Sent for {tenantName}.',

  // M6-TOPS-06 (ED-83): Contact support
  'support.category.question': 'Question',
  'support.category.problem': 'Something is not working',
  'support.category.billing': 'Billing',
  'support.category.other': 'Other',
  'support.request.subject': '[{reference}] {category} from {organisationName}',
  'support.request.preheader': 'A Contact support message from {organisationName}.',
  'support.request.intro': 'A Contact support message was sent from {product}.',
  'support.request.detail.reference': 'Reference: {reference}',
  'support.request.detail.category': 'Category: {category}',
  'support.request.detail.organisation': 'Organisation: {name} (slug {slug}, id {id})',
  'support.request.detail.person': 'From: {name} <{email}>',
  'support.request.detail.roles': 'Roles: {roles}',
  'support.request.detail.plan': 'Plan: {plan}',
  'support.request.detail.app': 'App version: {appVersion}',
  'support.request.detail.server': 'Server version: {serverVersion}',
  'support.request.detail.userAgent': 'User agent: {userAgent}',
  'support.request.detail.sentAt': 'Sent at: {sentAt}',
  'support.request.message': 'Message:',
  'support.request.reply':
    'Reply to {email} and keep the reference in the subject. To look into their data, ask an Administrator of the organisation to grant support access (Settings > Support access).',
  'support.request-received.subject': 'We received your message {reference}',
  'support.request-received.preheader': 'Your message to {product} support, reference {reference}.',
  'support.request-received.intro':
    'Thank you for contacting {product} support. We received your message; its reference is {reference}.',
  'support.request-received.reply':
    'We reply by email to this address. If you write to us about it again, please mention {reference}.',
  'support.request-received.copy': 'A copy of your message:',

  // ED-87: the control-plane mails (rendered with `notification.message`): the sign-up's confirmation link and the
  // payer's billing mails. `{amount}` and `{day}` values are formatted in the recipient's regional format first.
  'signup.verify.title': 'Confirm your email for {product}',
  'signup.verify.body':
    'Hello {name}, confirm your email address to finish signing up to {product}. Then create your organisation, or join one that invited you. The link works for {hours} hours. If you did not sign up, ignore this email.',
  'signup.verify.cta': 'Confirm your email',
  'billing.cta.plan': 'Open Plan and billing',
  'billing.cta.pay': 'Pay now',
  'billing.cta.choose': 'Choose a plan',
  'billing.cta.approve': 'Approve your renewal',
  'billing.cta.invoices': 'Open invoices',
  'billing.cta.signup': 'Sign up again',
  'billing.payment-failed.title': 'The payment of your {plan} plan failed',
  'billing.payment-failed.body':
    'We could not charge {amount} to your saved payment method ({reason}). {retry} You can pay now in Settings > Plan and billing. The plan keeps working until {graceEnd}; after that the Free limits apply.',
  'billing.payment-failed.retry': 'We will try again on {day}.',
  'billing.payment-failed.no-retry': 'We will not try again automatically.',
  'billing.ended.title': 'Your {plan} plan has ended',
  'billing.ended.body':
    'The renewal of your {plan} plan was not paid, so the organisation is on the Free limits now. Nothing was deleted. Choose a plan again in Settings > Plan and billing at any time.',
  'billing.approve.title': 'Approve your renewal',
  'billing.approve.body':
    'Your {plan} plan renews on {day} for {amount} (GST included where it applies). {why} Approve and pay the renewal in Settings > Plan and billing before {day} to keep the plan without a break.',
  'billing.approve.why.limit':
    'Indian card and UPI rules need your own approval for an automatic payment above INR 15,000, so we do not charge your saved payment method.',
  'billing.approve.why.cannot': 'Your saved payment method cannot be charged.',
  'billing.approve.why.location':
    'Your saved card was issued in India, and a customer in India pays in rupees with GST, so we do not charge it in this currency. Choose India in Billing details and choose your plan again to pay in rupees, or approve the renewal with a card issued outside India.',
  'billing.renews.title': 'Your {plan} plan renews on {day}',
  'billing.renews.body':
    'We have asked for {amount} to be charged to your saved payment method ({method}) for the period from {day}. Your bank or UPI app sends a notice at least 24 hours before the debit. To stop it, cancel the subscription in Settings > Plan and billing.',
  'billing.renews.method': 'card or UPI',
  'billing.grace.title': 'Your {plan} plan is in its grace period',
  'billing.grace.body':
    'The renewal due on {day} is not paid yet. The plan keeps working until {graceEnd}; after that the Free limits apply (nothing is deleted). Pay now in Settings > Plan and billing.',
  'billing.price-increase.title': 'The price of your {plan} plan changes on {day}',
  'billing.price-increase.body.monthly':
    'The monthly price of the {plan} plan changes from {from} to {to} (before tax). Your renewals that start before {day} keep the current price; the new price applies from the first renewal on or after that day. Nothing else changes. You can change or cancel the plan at any time in Settings > Plan and billing.',
  'billing.price-increase.body.yearly':
    'The yearly price of the {plan} plan changes from {from} to {to} (before tax). Your renewals that start before {day} keep the current price; the new price applies from the first renewal on or after that day. Nothing else changes. You can change or cancel the plan at any time in Settings > Plan and billing.',
  'billing.invoice.title': 'Invoice {number}',
  'billing.invoice.body':
    'Thank you for your payment of {amount} for {description}. Your GST tax invoice {number} is in Settings > Plan and billing > Invoices (PDF).',
  'billing.credit-note.title': 'Credit note {number}',
  'billing.credit-note.body':
    'We issued credit note {number} of {amount} for a refund. The refund reaches your account in 5-7 working days. Your invoices and credit notes are in Settings > Plan and billing > Invoices.',
  'billing.unfinished.title': 'We cancelled your {product} subscription',
  'billing.unfinished.body.refunded':
    'You paid for the {plan} plan on {day}, but the organisation was never created. We have cancelled the subscription and refunded the payment in full; your bank shows it within 5-7 working days. A credit note follows by email. To start again, sign up once more.',
  'billing.unfinished.body.manual':
    'You paid for the {plan} plan on {day}, but the organisation was never created. We have cancelled the subscription and will refund the payment in full within a few working days. To start again, sign up once more.',
  'lifecycle.cancelled.title': '{organisation} has been cancelled',
  'lifecycle.cancelled.body':
    'Your organisation {organisation} on {product} was cancelled on {cancelledOn}. Nobody can sign in to it any more, and nothing in it changes. Its data is kept until {purgeOn}. On that day everything in it is deleted for good: assets, people, history, files and sign-ins.',
  'lifecycle.purge-soon.title': '{organisation} will be deleted on {purgeOn}',
  'lifecycle.purge-soon.body':
    'Your organisation {organisation} on {product} was cancelled on {cancelledOn}. On {purgeOn} everything in it is deleted for good: assets, people, history, files and sign-ins. After that day it cannot be restored.',
  'lifecycle.export':
    'To get a full copy of your data before {purgeOn}, write to {supportEmail}. We send you the same archive as Settings > Data export: a spreadsheet of every kind of record and all your stored files.',
  'lifecycle.mistake':
    'If the cancellation is a mistake, write to {supportEmail} before {purgeOn}. Your organisation can then be restored as it was.',
};

/** Locale tag -> catalogue. Keys are lower-case BCP 47 tags (`en`, `en-gb`, `de`...). */
export const CATALOGUES: Record<string, Catalogue> = { en, es, fr, hi, de, ar, bn };

export const DEFAULT_LOCALE = 'en';

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** The catalogue key to use for a requested locale: exact, then primary language, then `en`. */
export function resolveLocale(requested: string | undefined): string {
  if (!requested || !LOCALE.test(requested)) return DEFAULT_LOCALE;
  const tag = requested.toLowerCase();
  if (CATALOGUES[tag]) return tag;
  const language = tag.split('-')[0]!;
  return CATALOGUES[language] ? language : DEFAULT_LOCALE;
}

export type Translator = (
  key: string,
  vars?: Record<string, string | number | undefined>,
) => string;

/**
 * ED-87: the texts of a mail built in code (the control-plane mails) in a recipient's language: `{product}` is filled
 * in; any other value is given already formatted (in the recipient's regional format).
 */
export function mailText(language: string | null | undefined): Translator {
  const t = translator(resolveLocale(language ?? undefined));
  return (key, vars = {}) => t(key, { product: 'Axemtra', ...vars });
}

/** A translator bound to `locale`; a missing key falls back to English, then to the key itself. */
export function translator(locale: string): Translator {
  const catalogue = CATALOGUES[locale] ?? en;
  return (key, vars = {}) => {
    const template = catalogue[key] ?? en[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (_m, name: string) => {
      const value = vars[name];
      return value === undefined ? '' : String(value);
    });
  };
}
