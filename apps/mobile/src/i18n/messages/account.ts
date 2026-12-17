/** English messages: me (the Me tab and its sheets: Switch organisation, Time zone, Delete my account). */
export const accountMessages = {
  me: {
    title: 'Me',
    /** Shown as the person's name until the phone knows it. */
    signedIn: 'Signed in',
    /** Used inside other sentences when the phone does not know the organisation's name yet. */
    thisOrganisation: 'this organisation',
    close: 'Close',
    organisation: {
      title: 'Organisation',
      /** The button on the Organisation row (only for an email with sign-ins in several organisations). */
      switch: 'Switch',
      switchHint: 'Opens your other organisations',
    },
    /** M6-MOBL-03 (ED-95): the setting "Notifications on this phone" (off by default). */
    push: {
      title: 'Notifications on this phone',
      explain:
        'Get a notification on this phone for what needs you soon: an asset checked out to you, a loan that is due or overdue, a blocked upload. Choose which ones in Notification settings on the web (the Phone column). Off until you turn it on; the phone then asks for its permission.',
      channel: 'Asset Tracker',
      on: 'On. You can turn it off here at any time.',
      denied:
        "Notifications are blocked for Asset Tracker in this phone's settings. Allow them there, then turn this on again.",
      failed: 'We could not turn on notifications. Check the connection and try again.',
      unsupported: {
        expoGo:
          'Not available in Expo Go on Android. Notifications work in the app from the store.',
        noProject: 'Not available in this test build of the app.',
        platform: 'Only available on a phone.',
      },
    },
    timeZone: {
      title: 'Time zone',
      openHint: 'Opens Time zone',
      closeHint: 'Closes Time zone',
      /** `{zone}` is the organisation's time zone, for example Asia/Kolkata. */
      sameAsOrganisation: 'Same as the organisation ({zone})',
      intro:
        'How times are shown to you, here, in the web app and in your emails. Due dates and "today" follow the organisation\'s time zone.',
      searchLabel: 'Search time zones',
      searchPlaceholder: 'City, region or UTC offset',
      none: 'No time zone matches.',
      /** `{count}` is how many more zones match than are listed. */
      more: '{count} more: type more of the name.',
      saveFailed: 'Saving failed. Try again.',
      /** The problems of saving the person's own time zone. */
      problems: {
        offline: 'No connection to the server. Changing the time zone needs a connection.',
        failed: 'Saving the time zone failed. Try again.',
      },
    },
    devServer: 'Server (development)',
    twoStep: {
      title: 'Two-step sign-in',
      on: 'On',
      off: 'Off (turn it on in the web app)',
    },
    scanTimings: {
      title: 'Scan timings',
      none: 'No scans yet',
    },
    appearance: {
      title: 'Appearance',
      theme: 'Theme',
      themes: {
        system: 'System',
        light: 'Light',
        dark: 'Dark',
      },
      accent: 'Accent colour',
      /** The names of the accent colour presets. */
      accents: {
        violetPink: 'Violet-pink',
        teal: 'Teal',
        blue: 'Blue',
        orange: 'Orange',
        green: 'Green',
        rose: 'Rose',
        purple: 'Purple',
        graphite: 'Graphite',
      },
      note: 'Kept on this phone. Status colours stay the same.',
    },
    about: {
      version: 'App version',
      updateRequired: 'Update required',
      /** `{version}` is the newest app version, for example 0.8.0. */
      available: '{version} available',
      privacy: {
        title: 'Privacy policy',
        notPublished: 'Not published yet',
        hint: 'Opens the privacy policy in the browser',
      },
      help: {
        title: 'Help and support',
        contactTeam: 'Contact the Asset Tracker team',
        askAdministrator: "Ask your organisation's administrator",
        openHint: 'Opens Help and support',
        openBrowserHint: 'Opens the support page in the browser',
      },
      deleteInfo: {
        title: 'Deleting your account',
        subtitle: 'What is deleted, what is kept, how long it takes',
        hint: 'Opens the page on account deletion in the browser',
      },
    },
    lostPhone:
      'Lost this phone? Sign it out from the web app: open the menu under your name and choose Security.',
    /** Switch organisation and Delete my account wait for the retry queue to be empty. */
    queued: {
      /** `{count}` is the number of actions in the retry queue. */
      title_one: '{count} action is waiting to be sent',
      title_other: '{count} actions are waiting to be sent',
    },
    switchOrganisation: {
      title: 'Switch organisation',
      closeHint: 'Closes Switch organisation',
      /** `{name}` is the organisation the person is in now. */
      inCurrent: 'You are in {name}. Your other organisations:',
      others: 'Your other organisations:',
      blocked:
        'Send them first (Retry now in the queue, or discard what failed), then switch. An action is only ever sent to the organisation it was taken in.',
      asksForCode: 'Asks for your authenticator code',
      /** `{name}` is the organisation. */
      chooseHint: 'Chooses {name}',
      /** `{target}` is the organisation the phone will sign in to, `{current}` the one it leaves. */
      willClear:
        "This phone signs in to {target}. What it shows and keeps of {current} (the scan timings, Home's counts, the stocktake you were in) is cleared; nothing is lost on the server.",
      /** `{name}` is the organisation. */
      verifyFor: 'Verify for {name} with',
      authenticatorCode: 'Authenticator code',
      recoveryCode: 'Recovery code',
      codeLabel: 'Authentication code',
      /** `{name}` is the organisation. */
      codeHint: 'The code of your sign-in to {name}',
      enterCode: 'Enter the code.',
      /** `{name}` is the organisation. */
      confirm: 'Switch to {name}',
      problems: {
        offline: 'No connection to the server. Switching organisation needs a connection.',
        notFound: 'That organisation is no longer available to you.',
        conflict: 'You are already signed in to that organisation.',
        failed: 'Switching failed. Try again.',
        queueNotEmpty: 'Send the waiting actions first, then switch.',
      },
    },
    deleteAccount: {
      title: 'Delete my account',
      /** `{organisation}` is the organisation's name. */
      subtitle: 'Your account in {organisation} and your personal data',
      openHint: 'Opens Delete my account',
      closeHint: 'Closes Delete my account',
      loading: 'Loading what would be deleted...',
      /** `{organisation}` is the organisation's name. */
      switchedOff:
        'Your account in {organisation} is switched off at once; your personal data is erased a few days later.',
      keep: 'Keep my account',
      howItWorks: 'How account deletion works',
      /** After the deletion was sent. */
      done: {
        title: 'Your account is being deleted',
        /** `{date}` is the day the personal data is erased. */
        body: 'You are signed out everywhere. Your personal data is erased on {date}. Until then you can cancel with the link in the email we sent you.',
        /** Used for the date when it cannot be read. */
        fewDays: 'in a few days',
        /** `{count}` is the number of other organisations a confirmation link was emailed for. */
        others_one:
          'We also emailed you a link to confirm deleting your account in {count} other organisation.',
        others_other:
          'We also emailed you links to confirm deleting your accounts in {count} other organisations.',
      },
      deleted: {
        title: 'What is deleted',
        now: 'Now: you are signed out on every phone and browser, and your API keys stop working.',
        /** `{days}` is the number of days before the personal data is erased. */
        later:
          'After {days} days: your name, email address, phone number and other personal details, your notifications and saved views.',
      },
      kept: {
        title: 'What is kept, without your details',
        /** `{organisation}` is the organisation's name. */
        records:
          '{organisation}\'s records: which assets you had and when, stocktakes, repairs and the audit log show "Erased person".',
        /** Stands for the organisation's name in the line above when the phone does not know it. */
        theOrganisation: 'The organisation',
        /** `{count}` is the number of items still checked out to the person. */
        items_one:
          '{count} item is still checked out to you. It stays recorded under "Erased person"; your administrators are told.',
        items_other:
          '{count} items are still checked out to you. They stay recorded under "Erased person"; your administrators are told.',
      },
      /** `{organisation}` is the organisation's name. */
      lastAdministrator: 'You are the only Administrator of {organisation}',
      lastAdministratorBody:
        'An organisation needs at least one Administrator. Make someone else Administrator first (in the web app: Settings > Users), then delete your account. To close the whole organisation, contact support.',
      blocked:
        'Send them first (Retry now in the queue, or discard what failed): they would be lost with your sign-in.',
      confirmTitle: 'Confirm it is you',
      /** `{email}` is the person's email address. */
      passwordHint: 'The password of {email}',
      codeLabel: 'Authenticator code',
      codeHint: 'The 6-digit code from your authenticator app',
      /** `{organisations}` is the names of the other organisations, separated by commas. */
      all: 'Also delete my accounts in {organisations} (we email you a link for each)',
      allLabel: 'Also delete my accounts in other organisations with this email',
      enterPassword: 'Enter your password.',
      enterCode: 'Enter the 6-digit code from your authenticator app.',
      problems: {
        offline: 'No connection to the server. Deleting your account needs a connection.',
        wrongPassword: 'The password or code is incorrect.',
        lastAdministrator:
          'You are the only Administrator of this organisation. Make someone else Administrator first (in the web app: Settings > Users).',
        failed: 'Deleting the account failed. Try again.',
      },
    },
  },
} as const;
