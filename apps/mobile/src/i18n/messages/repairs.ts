/** English messages: repairs (the Log repair and Close repair sheets, the words of their rules and refusals). */
export const repairsMessages = {
  repairs: {
    /** Title of the sheet, by what it does. */
    title: {
      open: 'Log repair',
      close: 'Close repair',
    },
    done: {
      logged: 'Repair logged',
      closed: 'Repair closed',
      /** `{tag}`: the asset's tag. */
      loggedFor: 'Repair logged for {tag}.',
      closedLine: 'The repair of {tag} is closed.',
      scanning: 'The photo is being checked for viruses; it shows once it is clean.',
    },
    queued: {
      sent: 'Sent',
      /** `{summary}`: what was sent (Log a repair for ...). */
      sentLine: '{summary}: done.',
      failed: 'Failed',
      /** `{summary}`: what is waiting. */
      waiting:
        'Saved, will retry: {summary}. It is sent when the connection is back; nothing is applied twice.',
    },
    loading: 'Loading',
    /** The sheet could not read the asset or the repair. */
    offline: {
      title: 'No connection to the server',
      close:
        'A repair is closed with its latest version, which needs the connection. Try again when it is back.',
      open: 'Open the asset again once the connection is back.',
    },
    missing: {
      title: 'Could not open this',
      body: 'The asset or the repair may have been removed or be outside your locations.',
    },
    /** `{name}`: the asset's status. */
    status: 'Status: {name}',
    /** The repair being closed: `{title}`, `{date}` it was reported. */
    summary: '{title} · reported {date}',
    /** The same with the quoted cost: `{cost}` is money. */
    summaryQuoted: '{title} · reported {date} · quoted {cost}',
    notPossible: {
      title: 'Not possible now',
      /** `{tag}`: the asset, `{name}`: who holds it. */
      checkedOut:
        '{tag} is checked out to {name}. Check it in first; the check-in offers Log a repair.',
      cannot: 'A repair cannot be opened for this asset in its current state or with your role.',
      back: 'Back to the card',
    },
    form: {
      date: 'Date',
      finishedOn: 'Finished on',
      /** The format of the date to type (the year, month and day, in the order they are typed). */
      dateHint: 'YYYY-MM-DD',
      today: 'Today',
      yesterday: 'Yesterday',
      what: 'What happened',
      whatHint: 'For example "Cracked screen, replace".',
      details: 'Details (optional)',
      resolution: 'What was done (optional)',
      quotedCost: 'Quoted cost (optional)',
      finalCost: 'Final cost (optional)',
      /** `{currency}`: the organisation's currency code (USD). */
      costHint: 'In {currency}.',
      costHintOpen: 'In {currency}. You can change it when you close the repair.',
      statusWhile: 'Asset status while it is being repaired',
      keepStatus: 'Keep its current status',
      statusWhenDone: 'Asset status when done',
      statusBefore: 'The status it had before',
      waitingPhoto: 'Waiting for the photo to finish',
      saving: 'Saving…',
      save: 'Save',
      close: 'Close repair',
    },
    /** The state of a repair. */
    statusLabel: {
      open: 'Open',
      in_progress: 'In progress',
      completed: 'Done',
      cancelled: 'Cancelled',
    },
    /** The kind of a repair. */
    kind: {
      repair: 'Repair',
      maintenance: 'Maintenance',
      inspection: 'Inspection',
      upgrade: 'Upgrade',
    },
    /** An amount of money as the phone shows it: the currency code, then the number (never a symbol). */
    money: '{currency} {amount}',
    /** The label of the queue entries. */
    summaryOpen: 'Log a repair for {tag}: {title}',
    summaryClose: 'Close the repair of {tag}: {title}',
    validation: {
      chooseDate: 'Choose a date.',
      dateFormat: 'Enter the date as YYYY-MM-DD, for example 2026-12-02.',
      future: 'The date cannot be in the future.',
      beforeReported: 'The date cannot be before the repair was reported.',
      describe: 'Describe what needs doing.',
      /** `{max}`: the most characters allowed (a number). */
      atMost: 'At most {max} characters.',
      /** `{example}`: an amount in the person's format ("1,234.50", "1.234,50"). */
      amount: 'Enter an amount such as {example}.',
      /** The amount can be read two ways in the person's format ("1.234,5" where the decimal mark is "."). */
      amountAmbiguous: 'This amount can be read in two ways. Write it like {example}.',
      /** `{currency}`: the currency code (USD); `{count}`: how many decimals it has. */
      amountDecimals_one: 'Amounts in {currency} have at most {count} decimal place.',
      amountDecimals_other: 'Amounts in {currency} have at most {count} decimal places.',
      /** For a currency without decimals (JPY). */
      amountNoDecimals: 'Amounts in {currency} have no decimals.',
      field: 'Check this field.',
    },
    /** What the server refused (title and body of a banner). */
    failure: {
      generic: { title: 'Something went wrong', body: 'Try again.' },
      inFlight: {
        title: 'Still being processed',
        body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
      },
      checkedOut: {
        title: 'Checked out',
        body: 'The asset is checked out. Check it in first; the check-in offers Log a repair.',
      },
      changed: {
        title: 'This repair was changed',
        body: 'Someone changed the repair after you opened it. It has been reloaded; check and try again.',
      },
      notPossible: { title: 'Not possible now', body: 'The repair or the asset changed.' },
      forbidden: {
        title: 'Not allowed',
        body: 'Your role does not allow repairs. Ask an administrator if you need it.',
      },
      notFound: {
        title: 'Not found',
        body: 'This asset or repair does not exist or is outside your locations.',
      },
      invalid: { title: 'Check the form', body: 'Some fields need attention.' },
      signedOut: { title: 'Signed out', body: 'Your sign-in ended. Sign in again.' },
      server: {
        title: 'The server could not do this',
        /** `{status}`: the HTTP status the server answered (a number). */
        body: 'It answered {status}. Try again; nothing is applied twice.',
      },
    },
  },
} as const;
