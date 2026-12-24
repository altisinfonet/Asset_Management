/** English messages: custody (check-out, check-in, transfer) and the person screen. */
export const custodyMessages = {
  custody: {
    /** The sheet's title and the submit button, by action. */
    titles: {
      checkout: 'Check out',
      checkin: 'Check in',
      transfer: 'Transfer',
    },
    /** The submit button while the action is being sent. */
    sending: {
      checkout: 'Checking out…',
      checkin: 'Checking in…',
      transfer: 'Transferring…',
    },
    /** The headline of the done screen. */
    doneTitle: {
      checkout: 'Checked out',
      checkin: 'Checked in',
      transfer: 'Transferred',
    },
    /** One line saying what was done (the done screen and the queue). `{tag}` is the asset tag, `{target}` who or where it went. */
    describe: {
      checkout: 'Check out {tag}',
      checkoutTo: 'Check out {tag} to {target}',
      checkin: 'Check in {tag}',
      transfer: 'Transfer {tag}',
      transferTo: 'Transfer {tag} to {target}',
    },
    /** The check-in's condition choices. */
    condition: {
      label: 'Condition',
      notRecorded: 'Not recorded',
      good: 'Good',
      fair: 'Fair',
      poor: 'Poor',
      damaged: 'Damaged',
    },
    /** The quick chips under the expected return date. */
    presets: {
      tomorrow: 'Tomorrow',
      inAWeek: 'In a week',
      inAMonth: 'In a month',
      noDate: 'No date',
    },
    /** Checks the phone makes before sending. */
    validation: {
      dateFormat: 'Enter the date as YYYY-MM-DD, for example 2026-12-18.',
      datePast: 'The date cannot be in the past.',
      /** `{max}` is the most characters allowed. */
      maxCharacters: 'At most {max} characters.',
      chooseTarget: 'Choose who or where it goes.',
      alreadyThere: 'It is already there. Choose someone or somewhere else.',
      checkField: 'Check this field.',
    },
    /** What the sheet and the queue say about a failed action. */
    failure: {
      generic: {
        title: 'Something went wrong',
        body: 'Try again.',
      },
      alreadyCheckedOut: {
        title: 'Already checked out',
        body: 'This asset is already checked out. The card shows its current state; check it in first.',
        /** `{holder}` is who has it now. */
        bodyTo:
          'This asset is already checked out to {holder}. The card shows its current state; check it in first.',
      },
      notCheckedOut: {
        title: 'Not checked out',
        body: 'This asset has already been returned. The card shows its current state.',
      },
      notDeployable: {
        title: 'Cannot be checked out',
        body: 'The asset is not in a state that allows check-out (for example in repair, lost or pending). The card shows its current status.',
      },
      inFlight: {
        title: 'Still being processed',
        body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
      },
      keyReuse: {
        title: 'Could not send',
        body: 'This request was changed after it was first sent. Start the action again.',
      },
      changed: {
        title: 'This asset was changed',
        body: 'Someone changed this asset after you opened it. It has been reloaded; check the form and try again.',
        /** `{holder}` is who has it now. */
        bodyWith:
          'Someone changed this asset after you opened it (it is now with {holder}). It has been reloaded; check the form and try again.',
      },
      conflict: {
        title: 'Not possible now',
        body: 'The asset is not in a state that allows this.',
      },
      forbidden: {
        title: 'Not allowed',
        body: 'Your role does not allow this action. Ask an administrator if you need it.',
      },
      notFound: {
        title: 'Not found',
        body: 'This asset (or who or where you chose) does not exist or is outside your locations.',
      },
      invalid: {
        title: 'Check the form',
        body: 'Some fields need attention.',
      },
      signedOut: {
        title: 'Signed out',
        body: 'Your sign-in ended. Sign in again.',
      },
      tooMany: {
        title: 'Too many requests',
        body: 'Wait a moment, then try again.',
      },
      server: {
        title: 'The server could not do this',
        /** `{status}` is the HTTP status the server answered with. */
        body: 'It answered {status}. Try again; nothing is applied twice.',
        /** `{requestId}` is the reference to give to support. */
        bodyWithRequest:
          'It answered {status}. Try again; nothing is applied twice. Request {requestId}.',
      },
    },
    /** Why an Undo did not work. `{tag}` is the asset tag. */
    undo: {
      network:
        'Could not reach the server, so {tag} was not undone. Undo it in the web app if needed.',
      changed: '{tag} changed in the meantime, so this cannot be undone.',
      expired: 'Too late to undo {tag}.',
      /** `{detail}` is the reason the server gave. */
      withDetail: '{tag} could not be undone: {detail}',
      failed: '{tag} could not be undone.',
      /** The button; `{seconds}` is the time left. */
      button: 'Undo ({seconds}s)',
      /** `{seconds}` is how long Undo stays available. */
      hint: 'You can undo this for {seconds} seconds',
    },
    /** The request timed out (a developer message that can reach a person through a queued action). */
    timeout: 'The server did not answer in time.',
    /** The sheet, before the action is sent. */
    form: {
      loadOffline: {
        title: 'No connection to the server',
        body: 'Open the asset from its card once the connection is back.',
      },
      loadMissing: {
        title: 'Could not open this asset',
        body: 'It may have been removed or be outside your locations. Go back and scan it again.',
      },
      loading: 'Loading…',
      loadingLabel: 'Loading the asset',
      /** The asset could not be read again while the sheet opened. */
      stale: {
        title: 'Offline',
        body: 'The asset could not be read again. The action is saved and sent when the connection is back.',
      },
      /** `{name}` is who has the asset now. */
      from: 'From {name}',
      currentLocation: 'Current location',
      notAllowed: {
        title: 'Not possible now',
        /** `{action}` is the action's name (Check out, Check in, Transfer). */
        body: '{action} is not possible for this asset in its current state or for your role.',
        back: 'Back to the card',
      },
      /** Shown when the asset has an open repair. `{date}` is the day it was logged, `{title}` the repair's title. */
      openRepair: {
        title: 'Open repair',
        body: 'This asset has an open repair (logged {date}: {title}). Check it out anyway?',
      },
      targetTypes: {
        person: 'Person',
        location: 'Location',
        asset: 'Asset',
      },
      /** The three searches of the target picker. */
      targetSearch: {
        person: 'Search people by name or email',
        location: 'Search locations',
        asset: 'Search by tag or name',
      },
      checkoutTo: 'Check out to',
      transferTo: 'Transfer to',
      expectedReturn: {
        label: 'Expected return (optional)',
        hint: 'YYYY-MM-DD; leave empty when there is no due date.',
        placeholder: 'YYYY-MM-DD',
        /** `{date}` is the due date. */
        due: 'Due {date}',
      },
      notes: 'Notes (optional)',
      statusAfterCheckout: 'Status after check-out',
      statusAfterCheckin: 'Status after check-in',
      statusDefault: 'Default',
      statusDefaultReady: 'Default (ready)',
      locationNow: 'Location now',
      searchLocations: 'Search locations',
      physicalDestination: {
        label: 'Physical destination (optional)',
        placeholder: 'Only if it differs from where the new holder is',
      },
      reason: 'Reason (optional)',
      waitingForPhoto: 'Waiting for the photo to finish',
      /** The amber section under a poor or damaged condition. */
      repairHint: {
        title: 'Needs a repair?',
        withRepairs:
          'Check it in here, then press Log a repair on the next screen: the repair can move it to a status such as In repair.',
        withoutRepairs:
          'Check it in here (choose a status such as In repair if your organisation has one). Someone who manages repairs can log the repair.',
      },
    },
    /** The done screen. */
    done: {
      /** The accessibility label of the big check mark. */
      success: 'Success',
      undone: 'Undone',
      /** `{tag}` is the asset tag. */
      backAsWas: '{tag} is back as it was.',
      back: '{tag} is back.',
      /** `{date}` is the due date. */
      due: 'Due {date}',
      /** `{status}` is the status the asset has now. */
      statusAfter: {
        checkout: 'Status after check-out: {status}',
        checkin: 'Status after check-in: {status}',
        transfer: 'Status after transfer: {status}',
      },
      scanning: 'The photo is being checked for viruses; it shows in the history once it is clean.',
      logRepair: 'Log a repair',
      logRepairHint: 'Opens the repair sheet for this asset',
      scanNext: 'Scan next',
    },
    /** The action could not be sent at once and waits in the queue. */
    queued: {
      sentTitle: 'Sent',
      /** `{summary}` is what was done ("Check out AT-00123 to A. Chen"). */
      sent: '{summary}: done.',
      failedTitle: 'Failed',
      /** `{summary}` is what was done ("Check out AT-00123 to A. Chen"). */
      saved:
        'Saved, will retry: {summary}. It is sent when the connection is back; nothing is applied twice.',
    },
    /** The person screen. */
    person: {
      fallbackName: 'Person',
      noLicences: 'Your role does not show licences.',
    },
    /** ED-109: the receiver's confirmation (tick box, done screen, asset card). */
    receipt: {
      ask: 'Ask {name} to confirm',
      earlierReport: 'Earlier report: “{comment}”',
      settingUnknown: "Couldn't read your organisation's setting. Tick to ask {name} to confirm.",
      emailed: 'We e-mailed {name} a link.',
      noEmail: '{name} has no e-mail address.',
      confirmNow: 'Let {name} confirm now',
      afterSend: 'You can confirm once this is sent',
      waiting: 'Waiting for confirmation',
      reported: 'Reported as not right by {name}',
      sortedBy: 'Sorted by {user}, {date}',
      confirmHere: 'Confirm on this screen',
    },
    /** ED-109: the screen turned towards the receiver. */
    handOver: {
      title: 'Confirm on this screen',
      giving: '{staff} is giving you {tag}',
      received: 'I received {tag}',
      yourName: 'Your name',
      confirm: 'Confirm',
      notRight: "This isn't right",
      whatsWrong: "What's wrong?",
      counter: '{used} / {max}',
      send: 'Send',
      recordedWith: "This is recorded with {staff}'s account.",
      thankYou: 'Thank you',
      thankYouText: 'Your answer is recorded.',
      back: 'Back to the asset',
      confirmed: 'This hand-over is already confirmed.',
      sorted: 'This report was already marked as sorted.',
      ended: 'This hand-over has ended.',
      notAllowed: 'You need permission to hand out assets to record a confirmation.',
      required: 'This field is required.',
      offline: 'Could not reach the server. Check the connection and try again.',
    },
  },
} as const;
