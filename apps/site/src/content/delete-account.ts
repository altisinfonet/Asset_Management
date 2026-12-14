/**
 * The public "Delete your account" page (the web link the app stores ask for, M6-MOBL-02, ED-80). A copy of the web
 * app's `deleteAccountInfo` texts (apps/web/src/i18n/messages/account-deletion.ts), with `{product}` where they name
 * the product, `{email}` for the support mailbox and `{days}` for the grace period. DRAFT FOR THE LAWYER (F-11, F-31).
 * `delete-account.test.ts` fails when the web app's texts change and this copy does not.
 */
export const GRACE_DAYS = 7;

export const deleteAccountText = {
  title: 'Delete your {product} account',
  draft: 'Draft: this text is being reviewed and may change.',
  intro:
    'Your {product} account belongs to an organisation (for example your school or company). You can delete it yourself at any time. This page explains how, what is deleted, what is kept and how long it takes.',
  howHeading: 'How to delete your account',
  howApp: 'In the mobile app: open Me, then Delete my account. Confirm with your password.',
  howWeb:
    'On the web: sign in, open your account menu, then Security > Delete my account. Confirm with your password.',
  howOthers:
    'If you have accounts in several organisations with the same email, you can delete them all at once; we email you a link to confirm each one.',
  howEmail:
    'Cannot sign in? Ask an administrator of your organisation to delete your account, or email {email} from the address of your account.',
  deletedHeading: 'What is deleted',
  deletedNow:
    'At once: your account is switched off, you are signed out on every device and your API keys stop working.',
  deletedLater:
    'After {days} days: your name, email address, phone number, employee number, department, job title and notes, your notifications and saved views, the files attached to your person record and the text of your Contact support messages are erased.',
  keptHeading: 'What is kept',
  kept: 'Your organisation\'s records stay, without your details: which assets you had and when, stocktakes, repairs and loans show "Erased person". The audit log keeps who did what under a number, not your name, for as long as the organisation keeps its audit log. Backups are overwritten on their normal schedule.',
  timingHeading: 'How long it takes',
  timing:
    'Your account is switched off at once. Your personal data is erased {days} days later. Until then you can cancel with the link in the email we send you.',
  adminHeading: 'Administrators',
  admin:
    'The only Administrator of an organisation cannot delete their account: make someone else Administrator first. To close a whole organisation, export its data and contact support.',
  contactHeading: 'Questions',
  contact: 'Email {email}.',
} as const;

export type DeleteAccountKey = keyof typeof deleteAccountText;
