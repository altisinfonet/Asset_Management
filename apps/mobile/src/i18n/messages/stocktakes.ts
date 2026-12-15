/** English messages: stocktakes (the list, starting one, counting, the unexpected sheet, finishing). */
export const stocktakesMessages = {
  stocktakes: {
    /** Words that several places of the stocktake screens share (list badges, buttons, finish lines). */
    words: {
      found: 'Found',
      missing: 'Missing',
      unexpected: 'Unexpected',
      unknown: 'Unknown',
      notCounted: 'Not counted',
    },

    /** The stocktake's place, as one line under its name. */
    scope: {
      /** `{name}` is the name of a saved filter of the asset list. */
      filter: 'Filter: {name}',
      savedFilter: 'A saved filter',
      /** `{place}` is a location; the stocktake also counts the rooms and shelves inside it. */
      below: '{place} and below',
    },

    /** Progress shown for a stocktake. */
    progress: {
      /** `{percent}` is a whole number: how much of the expected set is counted. */
      percent: '{percent}%',
      /** "34 of 55 found": `{found}` of the `{expected}` assets expected. */
      found: '{found} of {expected} found',
      done: 'Done',
      cancelled: 'Cancelled',
    },

    /** The word for a scanned item with neither a tag nor a code. */
    unknownCode: 'Unknown code',

    /** The word after "Last: AT-00501" when a scan is answered. */
    outcome: {
      found: 'Found',
      alreadyCounted: 'Already counted',
      unexpected: 'Unexpected',
      unknown: 'Unknown',
    },

    /** The sentence said with a scan's answer (also read aloud by screen readers). `{label}` is the asset's tag or code. */
    scanText: {
      foundAgain: '{label} was already counted. Nothing changed.',
      found: '{label} found.',
      unexpectedAgain: '{label} was already recorded as unexpected.',
      /** `{place}` is the place the asset is registered in. */
      elsewhere: '{label} is not expected here: it is registered in {place}.',
      noPlace: '{label} is not expected here: it has no registered place.',
      unknownAgain: '{label} was already recorded as unknown.',
      unknownNew: '{label}: no asset you can see has this label. Recorded as unknown.',
    },

    /** Who holds a checked-out asset when the server gives no name. */
    holder: {
      anotherPlace: 'another place',
      anotherAsset: 'another asset',
      someone: 'someone',
    },

    /** The unexpected sheet's question. `{label}` is the asset's tag; `{holder}` who holds it; `{place}` a location. */
    question: {
      checkedOut: '{label} is checked out to {holder}, but it was found here.',
      inPlace: '{label} is registered in {place}, inside this place.',
      inPlaceNoName: '{label} is registered inside this place.',
      elsewhere: '{label} is registered in {place}.',
      noPlace: '{label} has no registered place.',
    },

    /** After "Last: MOB00019": `{holder}` is who holds the asset. */
    lastDetail: 'checked out to {holder}, found here',

    /** The reasons Check in here is not offered. */
    checkIn: {
      noRole: 'Your role cannot check assets in.',
      noPlace: 'This stocktake has no place to check it in at.',
    },

    /** What Submit did. `{applied}`, `{ignored}`, `{failed}` are the sentences of the three counts below. */
    completed: {
      summary: 'Stocktake completed: {applied}, {ignored}.',
      summaryFailed: 'Stocktake completed: {applied}, {ignored}, {failed}.',
      applied_one: '{count} change applied',
      applied_other: '{count} changes applied',
      ignored_one: '{count} left as it was',
      ignored_other: '{count} left as they were',
      failed_one: '{count} could not be applied',
      failed_other: '{count} could not be applied',
    },

    /** The words of a stocktake request the server refused (a notice: a title and a line). */
    problems: {
      generic: { title: 'Something went wrong', body: 'Try again.' },
      closed: {
        title: 'Stocktake closed',
        body: 'This stocktake was completed or cancelled; nothing more can be counted in it.',
      },
      inFlight: {
        title: 'Still being processed',
        body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
      },
      keyReuse: {
        title: 'Could not send',
        body: 'This request was changed after it was first sent. Do it again.',
      },
      notExpected: {
        title: 'Not expected here',
        body: 'Only the assets this stocktake expects can be marked Found or Missing.',
      },
      forbidden: {
        title: 'Not allowed',
        body: 'Your role cannot do this. Marking assets lost or moving them needs a role that can change assets; checking them in needs a role that can check assets in.',
      },
      notFound: {
        title: 'Not found',
        body: 'This stocktake does not exist, or it is outside your locations.',
      },
      conflict: {
        title: 'Not possible now',
        body: 'The stocktake changed meanwhile.',
      },
      changed: {
        title: 'Changed meanwhile',
        body: 'Someone changed this stocktake. It has been reloaded; check it and try again.',
      },
      invalid: {
        title: 'Check the stocktake',
        body: 'The server could not accept this.',
      },
      tooMany: {
        title: 'Too many unknown codes',
        body: 'Wait a minute before scanning more codes that match no asset.',
      },
    },

    /** The lines of the retry queue for stocktake requests. `{stocktake}` is the stocktake's name, `{tag}` an asset's tag. */
    queue: {
      theStocktake: 'the stocktake',
      anAsset: 'an asset',
      /** `{what}` is the name, place or filter of the stocktake being started. */
      start: 'Start the stocktake {what}',
      /** The same when the stocktake has no name, place or filter yet. */
      startUnnamed: 'Start a new stocktake',
      /** `{code}` is the code scanned. */
      scan: 'Count {code} in {stocktake}',
      markFound: 'Mark {tag} found in {stocktake}',
      markMissing: 'Mark {tag} missing in {stocktake}',
      markPending: 'Mark {tag} not counted in {stocktake}',
      flag: 'Flag {tag} for review in {stocktake}',
      clearFlag: 'Clear the flag of {tag} in {stocktake}',
      complete: 'Complete the stocktake {stocktake}',
      cancel: 'Cancel the stocktake {stocktake}',
    },

    /** What a person chose for an unexpected item, as a short word on its row. */
    decision: {
      move: 'To move',
      check_in: 'To check in',
      ignore: 'Ignored',
      flag: 'Flagged',
    },

    /** MOB-06: the list of stocktakes. */
    list: {
      title: 'Stocktakes',
      new: '+ New',
      newHint: 'Starts a new stocktake',
      openHint: 'Opens the stocktake',
      /** A row read aloud: `{name}`, `{status}` ("62%", "Done") and `{found}` ("34 of 55 found"). */
      rowLabel: '{name}: {status}, {found}',
      starting_one: '{count} stocktake starts when the connection is back.',
      starting_other: '{count} stocktakes start when the connection is back.',
      offline: {
        title: 'No connection to the server',
        body: 'The stocktakes could not be read. Pull down to try again.',
      },
      error: {
        title: 'Could not load the stocktakes',
        body: 'Pull down to try again.',
      },
      loading: 'Loading the stocktakes',
      inProgress: 'In progress',
      noneActive: 'No stocktake is being counted. Start one with + New.',
      completed: 'Completed',
    },

    /** MOB-06: starting a stocktake. */
    start: {
      title: 'New stocktake',
      by: {
        label: 'What to count',
        place: 'A place',
        filter: 'A saved filter',
      },
      place: {
        label: 'Place',
        limitedLabel: 'Place (your role is limited to some locations)',
        search: 'Search locations',
      },
      below: {
        label: 'Rooms and shelves below it',
        include: 'Include them',
        only: 'This place only',
      },
      filters: {
        loading: 'Loading the saved filters…',
        none: 'There is no saved filter. Save a filter of the asset list in the web app first.',
        label: 'Saved filter',
        /** `{name}` is the name of a filter another person shared. */
        shared: '{name} (shared)',
      },
      name: {
        label: 'Name (optional)',
        hint: "By default: the place or filter and today's date.",
      },
      start: 'Start',
      startHint: 'Takes the list of expected assets now and opens the counting screen',
    },

    /** MOB-06: counting one stocktake. */
    count: {
      /** The heading while the stocktake is not loaded yet. */
      titleFallback: 'Stocktake',
      /** The four counters that switch the list. */
      counter: {
        pending: 'Expected',
        found: 'Found',
        missing: 'Missing',
        /** Short for Unexpected: it has to fit a small button. */
        unexpected: 'Unexp.',
      },
      section: {
        pending: 'Expected, not yet scanned',
        found: 'Found',
        missing: 'Missing',
        unexpected: 'Unexpected and unknown',
      },
      empty: {
        pending: 'Every expected asset has been counted.',
        found: 'Nothing found yet.',
        missing: 'Nothing marked missing.',
        unexpected: 'Nothing unexpected so far.',
      },
      loadFailed: {
        offline: {
          title: 'No connection to the server',
          body: 'The stocktake could not be read. Try again when the connection is back.',
        },
        gone: {
          title: 'Stocktake not found',
          body: 'This stocktake does not exist, or it is outside your locations.',
        },
        error: {
          title: 'Could not load the stocktake',
          body: 'Try again.',
        },
        forget: 'Forget it on this phone',
      },
      /** Read aloud for the progress: `{percent}` and `{line}` ("34 of 55 found"). */
      progressLabel: '{percent} percent. {line}.',
      loading: 'Loading the stocktake',
      loadingList: 'Loading the list',
      loadingMore: 'Loading more',
      listFailed:
        'The list could not be read. Scanning still works: scans are saved and counted when the connection is back.',
      closed: {
        title: 'This stocktake is closed',
        cancelled: 'It was cancelled. Nothing more can be counted in it.',
        completed: 'It was completed. Nothing more can be counted in it.',
      },
      strip: {
        label: 'Scan the labels',
        hint: 'Each label is counted as soon as it is read. Keep scanning.',
        manualLabel: 'Tag or code',
      },
      last: {
        /** Before the tag of the last scan; the screen adds the space. */
        prefix: 'Last:',
        /** Read aloud: `{label}` is the tag, `{word}` the outcome, `{text}` the sentence of the answer. */
        accessibilityLabel: 'Last: {label} {word}. {text}',
        openHint: 'Opens the asset card',
      },
      /** What the Last: line says while a scan is on its way or saved. `{start}` is the label at the start of a sentence. */
      scan: {
        alreadySaved: 'Already saved',
        alreadySavedText: '{start} is already saved and is counted when it reaches the server.',
        sending: 'Sending…',
        sent: '{start} sent.',
        saved: 'Saved',
        /** `{label}` is the tag or code scanned. */
        savedText: 'No connection: {label} is saved and will be counted when back online.',
        /** `{start}` then the reason the server gave. */
        failedText: '{start}: {body}',
      },
      /** `{label}` is the asset's tag. */
      markedLater: {
        title: 'Saved on this phone',
        body: '{label} is marked when the connection is back. Nothing is applied twice.',
      },
      waiting_one: '{count} scan saved on this phone: counted when back online.',
      waiting_other: '{count} scans saved on this phone: counted when back online.',
      finish: 'Finish…',
      summary: 'Summary',
      finishHint: 'Shows what was found and missing before submitting',
      row: {
        unknownCode: 'No asset you can see has this code',
        /** `{name}` is who holds the asset. */
        checkedOutTo: 'checked out to {name}',
        registeredIn: 'registered in {place}',
        /** `{name}` is who counted the asset. */
        countedBy: 'by {name}',
        choose: 'Choose',
        byHand: 'By hand',
        /** Read aloud for an unexpected row: `{label}` then, when chosen, `{decision}`. */
        unexpected: '{label}, unexpected',
        unexpectedDecided: '{label}, unexpected, {decision}',
        chooseHint: 'Choose what to do with it',
        markHint: {
          found: 'Marks {label} found',
          missing: 'Marks {label} missing',
          pending: 'Marks {label} not counted',
        },
      },
    },

    /** The sheet for an unexpected asset. */
    sheet: {
      checkedOut: 'Checked out',
      unexpected: 'Unexpected',
      overdue: 'Overdue',
      /** `{date}` is the day the asset was due back. */
      wasDue: 'Was due {date}',
      due: 'Due {date}',
      chosen: 'Chosen: {decision}',
      flagged: 'Flagged for review',
      /** Used when the stocktake has no place name. */
      thisPlace: 'this place',
      checkIn: 'Check in here',
      /** `{place}` is the stocktake's place. */
      checkInHint: 'Checks it in at {place} when the stocktake is submitted',
      move: 'Move to {place}',
      moveHint: 'Moves it here when the stocktake is submitted',
      ignore: 'Ignore',
      ignoreHint: 'It stays registered where it is',
      flag: 'Flag for review',
      flagHint: 'Flags it at once; someone decides on the web',
      openAsset: 'Open the asset',
      later: 'Decide later',
    },

    /** Finishing: the summary, the choices and Submit. */
    finish: {
      beforeSubmit: 'Before you submit',
      summary: 'Summary',
      /** A line read aloud: `{label}: {value}`. */
      lineLabel: '{label}: {value}',
      notCountedYet: 'Not counted yet',
      checkedOutHere: 'Checked out, found here',
      unknownCodes: 'Unknown codes',
      foundElsewhere: 'Found at another place',
      pendingNote: 'Assets not counted yet count as missing when the stocktake is submitted.',
      unexpectedTitle: 'Unexpected assets',
      /** The choices made for unexpected assets, joined with commas. */
      decisions: {
        move_one: '{count} to move here',
        move_other: '{count} to move here',
        checkIn_one: '{count} to check in here',
        checkIn_other: '{count} to check in here',
        ignore_one: '{count} ignored',
        ignore_other: '{count} ignored',
        flag_one: '{count} flagged',
        flag_other: '{count} flagged',
        undecided_one: '{count} without a choice (left where it is)',
        undecided_other: '{count} without a choice (left where they are)',
        none: 'None chosen.',
      },
      flaggedTitle: 'Flagged for review',
      flagged_one:
        '{count} item is flagged for review. It stays flagged after you submit and can be decided on the web; nothing is changed for it now.',
      flagged_other:
        '{count} items are flagged for review. They stay flagged after you submit and can be decided on the web; nothing is changed for them now.',
      /** Shown only when at least one asset is missing. */
      lost: {
        label_one: 'The missing asset',
        label_other: 'The {count} missing assets',
        keep: 'Leave as they are',
        markLost_one: 'Mark the missing asset as lost',
        markLost_other: 'Mark the {count} missing assets as lost',
      },
      waiting_one:
        '{count} scan is still saved on this phone: it is sent before the stocktake is completed.',
      waiting_other:
        '{count} scans are still saved on this phone: they are sent before the stocktake is completed.',
      note: 'Note (optional)',
      submit: 'Submit',
      submitHint: 'Completes the stocktake with these choices',
      keepOpen: 'Keep open',
      keepOpenHint: 'Back to counting; the stocktake stays open',
      cancelAsk: 'Cancel this stocktake? Its counts are kept but nothing is applied.',
      cancelYes: 'Yes, cancel the stocktake',
      cancelNo: 'No',
      cancel: 'Cancel the stocktake',
      backToList: 'Back to the list',
    },

    /** After Submit or Cancel. */
    done: {
      submitted: 'Submitted',
      notApplied: 'Not applied',
      notAppliedHelp: "The web app's stocktake lists them; they can be fixed there.",
      savedTitle: 'Saved on this phone',
      completeLater:
        'No connection: the stocktake is completed when the connection is back, after the scans waiting before it. Nothing is applied twice.',
      cancelLater:
        'No connection: the stocktake is cancelled when the connection is back. Nothing is applied twice.',
    },
  },
} as const;
