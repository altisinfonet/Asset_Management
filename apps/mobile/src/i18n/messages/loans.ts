/** English messages: loans (the loaner pools, the loan desk and the words of loan and return refusals). */
export const loansMessages = {
  loans: {
    /** The borrower, in a sentence where no name is known. */
    theBorrower: 'The borrower',
    /** The device, in a sentence where no tag is known. */
    theDevice: 'The device',
    /** A code or tag typed or scanned, quoted inside a sentence. `{code}` is what was typed. */
    quoted: '"{code}"',
    /** The chips under the due date and the checks of a typed due date. */
    due: {
      tomorrow: 'Tomorrow',
      inAWeek: 'In a week',
      poolDefault: 'Pool default',
      problem: {
        choose: 'Choose a due date.',
        format: 'Enter the date as YYYY-MM-DD, for example 2026-12-18.',
        past: 'The due date cannot be in the past.',
        /** `{date}` is the latest due date the pool allows. */
        tooLate: 'The pool allows loans until {date} at most.',
      },
    },
    days: {
      late_one: '{count} day late',
      late_other: '{count} days late',
      left_one: '{count} day left',
      left_other: '{count} days left',
    },
    /** The badge and the line of a loan in the pool's list. */
    badge: {
      overdue: 'Overdue',
      dueToday: 'Due today',
      onLoan: 'On loan',
      dueIn_one: 'due in {count} day',
      dueIn_other: 'due in {count} days',
    },
    /** Why a device or a whole request was refused. `{code}` is the tag or what was scanned, `{name}` the borrower. */
    refusal: {
      failed: '{code}: that did not work.',
      forbidden: 'Your role does not allow loans. Ask an administrator if you need it.',
      tooManyLookups: 'Too many lookups found nothing. Wait a few minutes, then try again.',
      poolInactive: 'This pool is switched off and lends nothing.',
      notEligible: '{name} is not one of the people this pool lends to.',
      borrowerInactive: '{name} is inactive and cannot borrow.',
      borrowerNotFound: 'Nobody matches that borrower (or the person is outside your locations).',
      noDevice: 'No device of this pool is free.',
      past: 'The due date cannot be in the past.',
      /** `{message}` is the server's own explanation, without a final full stop. */
      tooLateWith: 'The due date is too late: {message}.',
      tooLate: 'The due date is later than the pool allows.',
      limitNext: '{name} already holds the most devices this pool allows.',
      limit: '{code}: {name} already holds the most devices this pool allows.',
      /** `{code}` here is already quoted (`"AT-1"`) or reads "the scanned label". */
      noMatch: 'No device matches {code}.',
      ambiguous: 'Several devices share {code}. Scan the label or type the asset tag.',
      notLoaner: '{code} is not a loaner device.',
      notInPool: '{code} is not in this loaner pool. Add it to the pool first.',
      alreadyOut: '{code} is already out.',
      /** `{status}` is the name of the device's status (In repair, Broken...). */
      notDeployableStatus: '{code} is {status} and cannot be lent. Choose another device.',
      notDeployable: '{code} cannot be lent right now.',
      notOnLoan: '{code} is not on loan.',
    },
    /** The queue's titles and words for a failed loan or return. */
    failure: {
      inFlight: {
        title: 'Still being processed',
        body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
      },
      notReturned: 'Not returned',
      notLent: 'Not lent',
    },
    /** The lines of the done list. `{tag}` is the device's asset tag. */
    done: {
      /** `{name}` is the borrower, `{due}` the due date. */
      lent: '{tag} lent to {name}, due {due}.',
      returned: '{tag} returned.',
      returnedLate_one: '{tag} returned, {count} day late.',
      returnedLate_other: '{tag} returned, {count} days late.',
    },
    /** The queue's one-line summary of a loan action saved on the phone. */
    summary: {
      /** `{label}` is "the scanned label". */
      deviceOfLabel: 'the device of {label}',
      lend: 'Lend {device} to {name}',
      lendNext: 'Lend the next available device of {pool} to {name}',
      return: 'Return {device}',
    },
    /** The loaner pools list (the Loaners tab). */
    pools: {
      title: 'Loaner pools',
      subtitle: 'Quick loans and returns',
      bulkReturn: 'Bulk check-in: scan returns',
      bulkReturnHint: 'Scan each device as it comes back',
      offline: {
        title: 'No connection to the server',
        body: 'The pools could not be read. Pull down to try again. Returns can still be scanned: they are saved and sent when the connection is back.',
      },
      error: {
        title: 'Could not load the pools',
        body: 'Pull down to try again.',
      },
      loading: 'Loading the pools',
      empty:
        'There is no active loaner pool you can lend from. Pools are set up in the web app (Loaners, Pools).',
      /** Spoken label of a pool card: `{name}`, then the three counts. */
      poolLabel: '{name}: {available} available, {onLoan} on loan, {overdue} overdue',
      poolHint: 'Opens the quick check-out of this pool',
      devices_one: '{count} device',
      devices_other: '{count} devices',
      /** The three counts under a pool: the label and its number. */
      available: 'Available {count}',
      onLoan: 'On loan {count}',
      overdue: 'Overdue {count}',
      /** How long the pool lends: `{count}` days, `{max}` the longest loan, `{perPerson}` the limit per borrower. */
      lends_one: 'Lends for {count} day',
      lends_other: 'Lends for {count} days',
      lendsMax_one: 'Lends for {count} day, {max} at most',
      lendsMax_other: 'Lends for {count} days, {max} at most',
      lendsPer_one: 'Lends for {count} day; up to {perPerson} per borrower',
      lendsPer_other: 'Lends for {count} days; up to {perPerson} per borrower',
      lendsMaxPer_one: 'Lends for {count} day, {max} at most; up to {perPerson} per borrower',
      lendsMaxPer_other: 'Lends for {count} days, {max} at most; up to {perPerson} per borrower',
    },
    /** The loan desk (quick check-out and bulk check-in). */
    desk: {
      poolFallback: 'Loaner pool',
      bulk: 'Bulk check-in',
      session: 'This session',
      clear: 'Clear list',
      /** `{summary}` is the queue's line of the action. */
      queued: 'No connection. Saved, will send: {summary}. Nothing is applied twice.',
      /** `{device}` is the tag or "The scanned label", `{problem}` the title of what went wrong. */
      lookupFailed: '{device}: {problem}.',
      /** Used for a device whose tag the answer did not name. */
      aDevice: 'A device',
      /** `{tag}` is the device picked by the pool, `{name}` the borrower, `{due}` the due date. */
      nextDone: '{tag} is the next available device: lent to {name}, due {due}. Hand over {tag}.',
      poolMissing: {
        title: 'Pool not found',
        body: 'This pool does not exist, is switched off, or is outside your locations.',
      },
      mode: {
        label: 'What are you doing',
        lend: 'Quick check-out',
        return: 'Bulk check-in',
      },
      borrower: {
        label: 'The borrower',
        hint: "Scan the borrower's badge (or type their email or badge number), or search below.",
        manual: 'Badge number or email',
        search: 'Or search people',
        searchPlaceholder: 'Search people by name or email',
        choose: 'Choose',
        /** Step heading once the borrower is chosen. */
        step: '1. The borrower',
        /** `{name}` is the borrower. */
        current: 'Borrower: {name}',
        changeHint: 'Choose another borrower',
        licencesHint: 'Opens {name} and the licences they hold',
        offline: 'No connection to the server: the borrower cannot be looked up now.',
        several: 'More than one person matches. Choose the borrower.',
        /** `{code}` is what was scanned or typed. */
        nobody: 'Nobody matches "{code}".',
        lookupFailed: 'The borrower could not be looked up. Try again or search by name.',
      },
      due: {
        label: 'Due date',
        /** `{count}` is the number of days the pool lends for. */
        hint_one: 'The pool lends for {count} day. YYYY-MM-DD.',
        hint_other: 'The pool lends for {count} days. YYYY-MM-DD.',
        /** The date format hint of the field; the format itself stays as the field expects it. */
        placeholder: 'YYYY-MM-DD',
        shown: 'Due {date}',
      },
      lend: {
        label: 'Scan the devices',
        hint: 'Each device is lent as soon as it is scanned.',
        manual: 'Device tag',
        next: 'Lend next available device',
        nextHint: 'The pool picks the device idle the longest and lends it at once',
      },
      return: {
        label: 'Scan each device as it comes back',
        hint: 'Every scan returns the device at once. Problems are listed below.',
      },
      pending_one: '{count} loan or return is waiting to send.',
      pending_other: '{count} loans or returns are waiting to send.',
      out: {
        title: 'Out now',
        noPerson: 'Not held by a person',
        /** `{person}` who holds it, `{date}` the due date, `{status}` "3 days late" or "due in 2 days". */
        line: '{person} · due {date} · {status}',
        checkIn: 'Check in',
        checkInHint: 'Returns {tag}',
        none: 'Nothing of this pool is out.',
      },
    },
  },
} as const;
