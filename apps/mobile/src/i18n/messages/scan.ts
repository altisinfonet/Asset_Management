/** English messages: scan (the Scan tab, the camera, what a scan answers, the scan strip of the stocktake and loan desk). */
export const scanMessages = {
  scan: {
    title: 'Scan',
    /** Under the title of the Scan tab: what the next scan does. */
    subtitle: {
      lookUp: 'Look up an asset',
      checkout: 'Scan the asset to check out',
      checkin: 'Scan the asset to check in',
      transfer: 'Scan the asset to transfer',
      repair: 'Scan the asset to log a repair',
    },
    /** Typing the tag by hand. */
    manual: {
      title: 'Enter a tag',
      intro: 'Type the asset tag (the text under the barcode) or the code under the QR code.',
      fieldLabel: 'Asset tag or label code',
      lookUp: 'Look up',
      backToCamera: 'Back to the camera',
      enterTag: 'Enter tag manually',
      enterManually: 'Enter manually',
    },
    starting: 'Starting the camera',
    permission: {
      title: 'Camera access',
      intro:
        'The camera reads asset labels: QR codes and barcodes. Nothing is recorded or uploaded.',
      blocked:
        "Camera access is turned off for this app, or restricted on this phone. Turn it on in the phone's settings, or enter the tag by hand.",
      denied: 'Camera access was not allowed.',
      allow: 'Allow camera',
    },
    camera: {
      viewfinder: 'Camera viewfinder',
      torch: 'Torch',
      torchHint: "Turns the phone's light on or off",
      /** The torch button while the light is on. */
      lightOn: 'Light on',
      /** The torch button while the light is off. */
      light: 'Light',
      lookingUp: 'Looking up…',
      /** Read aloud by a screen reader while a lookup runs. */
      lookingUpLabel: 'Looking up',
      point: 'Point at a QR code or barcode',
      errorTitle: 'The camera could not start',
      /** The phone gave no reason why the camera could not start. */
      startFailed: 'The camera could not start.',
      /** `{error}`: the reason the phone gave (a sentence). */
      errorBody: '{error} Enter the tag by hand instead.',
    },
    /** The line of the last scan result (continuous mode). */
    last: {
      /** Before the tag of the last result: "Last: AT-00124  Chromebook". */
      prefix: 'Last:',
      /** Read aloud. `{item}`: the tag or the code, `{title}`: the asset's name or the problem. */
      label: 'Last: {item}, {title}',
      hint: 'Opens the asset',
    },
    continuous: {
      label: 'Continuous scan',
      /** After the label, in a lighter style. */
      note: '(stay on the camera)',
      hint: 'Keeps the camera open and shows each result in the Last line',
    },
    problem: {
      createAsset: 'Create asset',
      createAssetHint: 'Creates a new asset with this code',
      /** `{title}`, `{body}`: the two texts of "This label cannot start a new asset". */
      labelNotCreatable: '{title}. {body}',
    },
    /** What the lookup of a code answers when it finds no asset. */
    lookup: {
      noAnswer: 'The server sent no answer.',
      signedOut: 'You were signed out. Sign in again.',
      failed: 'Something went wrong. Try again.',
      failedTitle: 'The lookup failed',
      notFound: {
        title: 'No asset with that label',
        /** `{code}`: what was scanned or typed. */
        body: 'Nothing matches {code} in your organisation and locations. Check the label, or enter the tag by hand.',
      },
      ambiguous: {
        title: 'Several assets have this serial number',
        body: 'Scan the asset label or enter the asset tag instead.',
      },
      throttled: {
        title: 'Too many lookups found nothing',
        /** `{wait}`: how long, from `waitMinutes` or `waitFew`. */
        body: 'Wait {wait}, then try again.',
        /** `{minutes}`: a number. */
        waitMinutes: '{minutes} min',
        waitFew: 'a few minutes',
      },
      offline: {
        title: 'No connection to the server',
        body: 'Check the Wi-Fi or mobile data, then try again.',
      },
      other: {
        accessory: 'Accessory',
        consumable: 'Consumable',
        /** `{kind}`: Accessory or Consumable, `{name}`: its name. */
        title: '{kind}: {name}',
        accessoryBody:
          'This label belongs to an accessory. The app shows assets only for now; open it in the web app.',
        consumableBody:
          'This label belongs to a consumable. The app shows assets only for now; open it in the web app.',
      },
    },
    /** The actions of the asset card, as listed by the scanner's result. */
    cardAction: {
      checkin: 'Check in',
      checkout: 'Check out',
      transfer: 'Transfer',
      openRepair: 'Log a repair',
    },
    /** Words for a label code whose tag the phone does not know yet (offline scans). */
    label: {
      scanned: 'the scanned label',
      /** The same, at the start of a sentence. */
      scannedStart: 'The scanned label',
    },
    /** The scan-to-result times of the Me tab. */
    timings: {
      /** `{shown}`: how many results are listed, `{values}`: their times in ms, `{total}`: all kept, `{median}`: ms. */
      summary: 'Last {shown}: {values} ms · median of {total}: {median} ms',
    },
    /** The camera strip of the stocktake and the loan desk. */
    strip: {
      working: 'Working…',
      next: 'Point at the next label',
      intro: 'The camera reads the labels one after another. Allow it, or type each code below.',
      /** The label of the field where a code is typed. */
      manualLabel: 'Tag or code',
      add: 'Add',
    },
  },
} as const;
