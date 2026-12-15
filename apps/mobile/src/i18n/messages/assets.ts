/** English messages: assets (the Assets tab, the asset card, creating an asset from a scan). */
export const assetsMessages = {
  assets: {
    title: 'Assets',
    scope: 'In your scope',
    /** Overdue badge of a row of the list and of the card. */
    overdue: 'Overdue',
    search: {
      label: 'Search assets',
      placeholder: 'Search by name, tag or serial',
    },
    /** The status chips of the list; each one is a list filter the web uses too. */
    filter: {
      all: 'All',
      ready: 'Available',
      out: 'On loan',
      overdue: 'Overdue',
      repair: 'Not deployable',
    },
    list: {
      errorTitle: 'Could not load the assets.',
      errorBody: 'Check the connection and try again.',
      rowHint: 'Opens the asset card',
      loading: 'Loading',
      loadingMore: 'Loading more',
      noMatch: 'No assets match.',
      none: 'No assets yet.',
    },
    /** The asset card (what a scan opens). */
    card: {
      /** The back link to the scanner. */
      back: 'Scan',
      backHint: 'Back to the scanner',
      scanAnother: 'Scan another label',
      loading: 'Loading the asset',
      lookingUp: 'Looking up…',
      /** A detail (location, model, category) still being read. */
      loadingValue: 'Loading…',
      logRepair: 'Log a repair',
      /** `{title}`: the asset's name. */
      photoOf: 'Photo of {title}',
      photoLoading: 'Loading the photo',
      noPhoto: 'No photo',
      /** The small heading above the holder's name. */
      holder: {
        person: 'With',
        location: 'Checked out to',
        asset: 'Part of',
      },
      /** The holder is a person the user may not see. */
      holderHidden: 'Someone outside your view',
      /** `{date}`: the expected return day. */
      due: 'Due {date}',
      /** `{name}`: the person holding the asset. */
      licencesOf: 'Licences of {name}',
      licencesHint: 'Opens the person and the licences they hold',
      archived: 'This asset is archived.',
      detail: {
        location: 'Location',
        model: 'Model',
        category: 'Category',
        serial: 'Serial',
        /** Read aloud for one line of the details: `{label}`: Location, `{value}`: Room 204. */
        line: '{label}, {value}',
      },
      actions: 'Actions',
      noActions: 'No actions you can take on this asset now. You can look it up.',
      blocked: 'An action for this asset is waiting to send. Send or discard it first.',
      repairAfterCheckin: 'To log a repair, check it in first: the check-in offers Log a repair.',
      repairs: {
        title: 'Repairs',
        /** `{date}`: the day the repair was reported. */
        reported: 'Reported {date}',
        /** `{date}`: the day the repair was finished. */
        done: 'done {date}',
        close: 'Close repair',
      },
      photos: {
        title: 'Custody photos',
        /** `{date}`: the day of the check-out. */
        lastCheckout: 'Last check-out, {date}',
        /** `{date}`: the day, `{who}`: the person it went to. */
        lastCheckoutTo: 'Last check-out, {date} to {who}',
        /** `{date}`: the day of the check-in. */
        lastCheckin: 'Last check-in, {date}',
        /** Read aloud for one photo: `{title}`: the line above (Last check-in, ...), `{n}` of `{total}`. */
        label: '{title}, photo {n} of {total}',
      },
      scanNext: 'Scan next',
    },
    /** Creating an asset from a code that matched nothing. */
    create: {
      title: 'New asset',
      done: {
        title: 'Asset created',
        /** `{percent}`: 0 to 100. */
        uploading: 'Uploading the photo {percent}%',
        scanning: 'The photo is being checked for viruses…',
        set: 'Photo set.',
        photoProblem: 'The asset was created without its photo',
        open: 'Open the asset',
      },
      queued: {
        sent: 'Sent',
        /** `{summary}`: what was sent (Create an asset (...)). */
        sentLine: '{summary}: done. Scan its label to open it.',
        /** `{summary}`: what is waiting (Create an asset (...)). */
        waiting: 'Saved, will retry: {summary}. It is created once when the connection is back.',
        /** Added after the sentence above when a photo was chosen. */
        photoNote:
          'The photo is not kept with it: add it from the card afterwards (web app, Edit).',
        failed: 'Failed',
      },
      scannedCode: 'Scanned code',
      useAs: 'Use the scanned code as',
      /** The three choices of what the scanned code is. */
      use: {
        tag: 'Asset tag',
        serial: 'Serial number',
        none: 'Neither (tag made automatically)',
      },
      loadingCategories: 'Loading the categories',
      category: {
        label: 'Category',
        placeholder: 'Search categories',
      },
      model: {
        label: 'Model (optional)',
        /** `{category}`: the chosen category. */
        placeholderOf: 'Search models of {category}',
        placeholder: 'Search models',
      },
      location: {
        label: 'Location (optional)',
        placeholder: 'Search locations',
      },
      name: 'Name (optional)',
      creating: 'Creating…',
      submit: 'Create',
      /** What the app calls an asset whose tag the server has not made yet. */
      newAsset: 'New asset',
      /** The label of the queue entry. `{what}`: the tag, the serial or the code. */
      summary: 'Create an asset ({what})',
      validation: {
        category: 'Choose a category.',
        /** `{max}`: the longest tag. */
        tag: 'A tag is 1 to {max} characters without spaces. Use the code as the serial number instead.',
        /** `{max}`: the longest name. */
        name: 'At most {max} characters.',
        field: 'Check this field.',
      },
      labelNotCreatable: {
        title: 'This label cannot start a new asset',
        body: 'It is an Asset Tracker label, and its code is made by the server for one asset. Create the asset in the web app and print a new label, or scan the barcode of the device itself.',
      },
      photo: {
        rejected: 'The photo was rejected by the file check.',
        tooLong:
          "The virus check took too long. The photo is under the asset's files; set it as the photo in the web app.",
        /** `{error}`: why, when the phone knows. */
        failedWith: 'The photo could not be set: {error}. Add it with Edit in the web app.',
        failed: 'The photo could not be set. Add it with Edit in the web app.',
      },
      /** What the server refused when creating (title and body of a banner). */
      failure: {
        generic: { title: 'Something went wrong', body: 'Try again.' },
        inFlight: {
          title: 'Still being processed',
          body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
        },
        tagTaken: {
          title: 'This tag is taken',
          body: 'Another asset of your organisation already has this tag. Use the code as the serial number, or let the tag be made automatically.',
        },
        forbidden: {
          title: 'Not allowed',
          body: 'Your role cannot create assets. Ask an asset manager or an administrator.',
        },
        notFound: {
          title: 'Not found',
          body: 'The category, model or location is gone or outside your locations.',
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
  },
} as const;
