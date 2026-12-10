/**
 * English messages of "Delete my account" (M6-MOBL-02, ED-80): Account > Delete account, the page after it, the
 * mailed confirm and cancel links, an Administrator's Delete account in Users, and the public page `/delete-account`.
 *
 * DRAFT FOR THE LAWYER: the texts of `deleteAccountInfo` (the public page, Google Play's web link) and the
 * "deleted / kept / when" lists are plain and factual drafts; the founder's lawyer finalises them (F-11, F-31). Keep
 * them in line with what the product does (ED-80, ED-62) when either changes.
 */
export const accountDeletionMessages = {
  accountDeletion: {
    title: 'Delete my account',
    description:
      'Your account in {organisation} is switched off at once and your personal data is erased after {days} days.',
    sectionHeading: 'Delete my account',
    sectionDescription:
      'Switch off your account in this organisation and have your personal data erased. You can cancel for a few days with the link we email you.',
    sectionAction: 'Delete my account...',
    loading: 'Loading what would be deleted...',
    loadFailed: 'Could not load the account details',
    deletedHeading: 'What is deleted',
    deleted: {
      signIn:
        'Your sign-in: you are signed out on every browser and phone at once, and your API keys stop working.',
      personal:
        'After {days} days: your name, email address, phone number, employee number, department, job title and notes, your notifications and saved views, and the files attached to your person record.',
    },
    keptHeading: 'What is kept, without your details',
    kept: {
      records:
        'The organisation\'s records: which assets you had and when, stocktakes, repairs and loans. They show "Erased person" instead of your name.',
      audit:
        'The audit log of who did what, which names your account by a number only. It is kept for the organisation as long as its audit retention says.',
    },
    whenHeading: 'When',
    when: 'Now: your account is switched off. In {days} days: your personal data is erased. Until then you can cancel with the link we email you.',
    itemsOut_one:
      '{count} item is still checked out to you. That is allowed: it stays recorded under "Erased person", and your administrators are told so they can collect it.',
    itemsOut_other:
      '{count} items are still checked out to you. That is allowed: they stay recorded under "Erased person", and your administrators are told so they can collect them.',
    lastAdminTitle: 'You are the only Administrator of {organisation}',
    lastAdminBody:
      'An organisation needs at least one Administrator. Make someone else Administrator first (Settings > Users), then delete your account. To close the whole organisation instead, export its data (Settings > Data export) and contact support: deleting an organisation is done by support for now.',
    lastAdminUsers: 'Open Users',
    lastAdminExport: 'Open Data export',
    confirmHeading: 'Confirm it is you',
    password: 'Password',
    totp: 'Authenticator code',
    totpHint: 'The 6-digit code from your authenticator app.',
    totpRequired: 'Enter the 6-digit code from your authenticator app.',
    reauthFailed: 'The password or code is incorrect.',
    passwordRequired: 'Enter your password.',
    allOrganisations: 'Also delete my accounts in other organisations with this email',
    allOrganisationsHint:
      'We email you a link for each of them: {names}. Nothing changes there until you use the link.',
    otherLastAdmin: '{name}: you are its only Administrator, so no link is sent for it.',
    typeEmail: 'Type your email address to confirm',
    typeEmailHint: 'Type {email}',
    typeEmailMismatch: 'Type your email address exactly as shown.',
    submit: 'Delete my account',
    cancel: 'Keep my account',
    done: {
      title: 'Your account is being deleted',
      description:
        'You are signed out everywhere. Your personal data is erased on {date}. Until then you can cancel with the link in the email we sent you.',
      others_one:
        'We also emailed you a link to confirm deleting your account in {count} other organisation.',
      others_other:
        'We also emailed you a link to confirm deleting your accounts in {count} other organisations.',
      noDate:
        'You are signed out everywhere. Your personal data is erased in a few days. Until then you can cancel with the link in the email we sent you.',
      info: 'How account deletion works',
      signIn: 'Back to sign in',
    },
    confirmLink: {
      title: 'Delete your account in another organisation?',
      description:
        'You asked to delete all your accounts with this email. This link deletes your account in one more organisation: you are signed out there and your personal data is erased after a few days.',
      submit: 'Delete my account there',
      codeTitle: 'Verify it is you',
      codeDescription:
        'Your account in that organisation uses two-step verification. Enter its code to confirm.',
      methodTotp: 'Authenticator code',
      methodRecovery: 'Recovery code',
      codeLabel: 'Code',
      codeWrong: 'That code is not right, or it was already used.',
      doneTitle: 'Your account in {name} is being deleted',
      doneDescription:
        'You are signed out there. Your personal data is erased on {date}; the email we sent has a link to cancel.',
      lastAdminTitle: 'You are the only Administrator there',
      lastAdminDescription:
        'That organisation needs at least one Administrator. Make someone else Administrator there first, then ask again.',
      invalidTitle: 'This link does not work',
      invalidDescription:
        'It was already used, or the account is no longer active. Nothing was changed.',
      expiredTitle: 'This link has expired',
      expiredDescription:
        'Nothing was changed. Sign in to that organisation and delete your account from Account > Delete account.',
    },
    cancelLink: {
      title: 'Cancel the deletion of your account?',
      description:
        'Your account is switched off and its personal data will be erased. Cancel to switch it on again; then sign in as before.',
      submit: 'Cancel the deletion',
      doneTitle: 'Your account in {name} is active again',
      doneDescription:
        'Sign in as before. Your earlier sign-ins on other devices stay signed out, and API keys you had must be created again.',
      signIn: 'Sign in',
      invalidTitle: 'This link does not work',
      invalidDescription:
        'The deletion was already cancelled, or the account was already erased. Nothing was changed.',
      expiredTitle: 'Too late to cancel',
      expiredDescription:
        'The account was due to be erased. Ask your administrator or contact support.',
    },
    admin: {
      action: 'Delete account',
      cancelAction: 'Cancel account deletion',
      title: 'Delete the account of {name}?',
      description:
        'Their account is switched off at once: signed out everywhere, API keys revoked. After {days} days their personal data is erased; their asset history and the audit log are kept under "Erased person". They get an email.',
      confirm: 'Delete account',
      done: 'The account of {name} is switched off. Its personal data is erased on {date}.',
      cancelTitle: 'Cancel the deletion of {name}?',
      cancelDescription:
        'Their account is switched on again with its earlier status. Their earlier sign-ins and API keys stay revoked.',
      cancelConfirm: 'Cancel deletion',
      cancelled: 'The deletion of {name} is cancelled.',
    },
    signInFooter: 'Delete your account',
  },
  deleteAccountInfo: {
    title: 'Delete your Asset Tracker account',
    draft: 'Draft: this text is being reviewed and may change.',
    intro:
      'Your Asset Tracker account belongs to an organisation (for example your school or company). You can delete it yourself at any time. This page explains how, what is deleted, what is kept and how long it takes.',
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
      'After {days} days: your name, email address, phone number, employee number, department, job title and notes, your notifications and saved views, and the files attached to your person record are erased.',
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
    // placeholder until the founder names the mailbox (F-27; ED-80 founder question 5)
    supportEmail: 'support@assettrack.com',
    signIn: 'Sign in',
  },
} as const;
