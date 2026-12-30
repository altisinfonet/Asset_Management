/**
 * English messages every area uses (buttons and states). An area keeps its own words in its own file; a text
 * moves here only when several areas show exactly the same words.
 */
export const commonMessages = {
  common: {
    back: 'Back',
    done: 'Done',
    cancel: 'Cancel',
    retry: 'Try again',
    retryNow: 'Retry now',
    change: 'Change',
    keep: 'Keep',
    discard: 'Discard',
    signOut: 'Sign out',
    signOutUnsent: {
      title: 'Sign out?',
      /** `{count}` is the number of actions in the retry queue. */
      body_one: '{count} action is not yet sent. Signing out will delete it from this phone.',
      body_other: '{count} actions are not yet sent. Signing out will delete them from this phone.',
      confirm: 'Sign out anyway',
    },
    openSettings: 'Open settings',
    openQueue: 'Open the queue',
    /** A date and a time together (`11 Dec 2026, 23:30`). */
    dateTime: '{date}, {time}',
    offline: {
      title: 'Could not reach the server',
      body: 'Saved on this phone; it is sent when the connection is back. Nothing is applied twice.',
    },
  },
} as const;
