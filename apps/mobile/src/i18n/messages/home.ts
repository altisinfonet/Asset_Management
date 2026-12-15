/** English messages: home (the signed-in person's first tab). */
export const homeMessages = {
  home: {
    offline: {
      title: 'Offline',
      body: 'Could not reach the server. Your sign-in is kept; pull down or reopen the app to try again.',
    },
    /** {name} is the person's display name. */
    greeting: 'Hello, {name}',
    /** Under the greeting: {organisation} is the organisation's name, {role} the role line (Technician...). */
    identity: '{organisation} · {role}',
    /** The role line of the person (by what they may do). */
    role: {
      administrator: 'Administrator',
      assetManager: 'Asset manager',
      technician: 'Technician',
      viewer: 'Viewer',
      signedIn: 'Signed in',
    },
    queue: {
      /** Spoken label of the queue button when nothing waits (when something waits it says how many: queue.waiting). */
      none: 'Waiting to send',
      hint: 'Opens the retry queue',
    },
    /** {scope} is the list of locations the person is limited to. */
    scopedTo: 'Scoped to: {scope}',
    stocktake: {
      title: 'Stocktake in progress',
      body: 'You were counting a stocktake on this phone.',
      resume: 'Continue the stocktake',
    },
    mfa: {
      title: 'Two-step sign-in required',
      body: 'Your organisation requires two-step sign-in. Turn it on in the web app (Account, Security), then sign in again here.',
    },
    actions: {
      title: 'What you can do',
      none: 'Your role has no field actions. Ask an administrator if you need them.',
      /** Spoken label of an action tile: {title}, {subtitle}. */
      label: '{title}, {subtitle}',
      /** The subtitle of an action that is not available yet: {arrives} is the release. */
      comingIn: '{subtitle} (coming in {arrives})',
      scan: {
        title: 'Scan a label',
        subtitle: 'Look up an asset by its QR code or barcode',
        hint: 'Opens the scanner',
      },
      checkout: {
        title: 'Check out',
        subtitle: 'Hand a device to a person or a place',
        hint: 'Opens the scanner; scan the asset next',
      },
      checkin: {
        title: 'Check in',
        subtitle: 'Take a device back',
        hint: 'Opens the scanner; scan the asset next',
      },
      transfer: {
        title: 'Transfer',
        subtitle: 'Hand a device straight to someone else',
        hint: 'Opens the scanner; scan the asset next',
      },
      loaners: {
        title: 'Loaner pool',
        subtitle: 'Quick loans and returns',
        hint: 'Opens the loaner pools',
      },
      repairs: {
        title: 'Repairs',
        subtitle: 'Log a repair from the field',
        hint: 'Opens the scanner; scan the asset next',
      },
      stocktake: {
        title: 'Stocktake',
        subtitle: 'Audit a room by scanning',
        hint: 'Opens the stocktakes',
      },
    },
    recent: {
      title: 'Recently changed',
      error: 'Could not load the assets.',
      loading: 'Loading…',
      empty: 'No assets yet.',
      overdue: 'Overdue',
      opensCard: 'Opens the asset card',
    },
    totals: {
      title: 'Assets in your scope',
      /** Spoken label of the total: {total} is the formatted number. */
      total_one: '{total} asset in your scope',
      total_other: '{total} assets in your scope',
      unknown: 'Assets in your scope not known',
      stale: 'Last known counts: the server cannot be reached.',
      unavailable: 'Counts not available: the server cannot be reached.',
      /** Spoken label of the trend line: {from} and {to} are the totals 12 weeks ago and now. */
      trend: 'Last 12 weeks: from {from} to {to}',
      summary: 'Status summary',
      available: 'Available',
      onLoan: 'On loan',
      overdue: 'Overdue',
      notDeployable: 'Not deployable',
      /** Spoken label of a count tile: {label} (Available...), {value} the number or "not known". */
      count: '{label}: {value}',
      notKnown: 'not known',
    },
  },
} as const;
