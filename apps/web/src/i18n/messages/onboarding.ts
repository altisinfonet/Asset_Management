/**
 * English messages of the first-run set-up guide (M4-TOPS-03, ED-60): the guide in Settings, the
 * dashboard card and the editable settings of Settings > Organisation.
 */
export const onboardingMessages = {
  setup: {
    title: 'Set-up guide',
    description:
      'Five short steps to get {name} ready. Do them in any order, skip what you do not need, and come back here from Settings at any time.',
    progress: '{done} of {total} steps finished',
    loadFailed: 'We could not load the set-up guide.',
    hide: 'Hide the guide',
    hidden: 'Guide hidden. You can open it again from Settings, Set-up guide.',
    hiddenBanner: 'The set-up guide is hidden from your dashboard.',
    show: 'Show it on the dashboard again',
    shown: 'The guide is back on your dashboard.',
    completedTitle: 'Your organisation is set up',
    completedBody:
      'Every step is done or skipped. You can still open any step below to change your answer.',
    toDashboard: 'Go to the dashboard',
    states: { pending: 'To do', done: 'Done', skipped: 'Skipped' },
    markDone: 'Mark as done',
    skip: 'Skip this step',
    undo: 'Put back on the list',
    saveFailed: 'We could not save that. Try again.',
    stepList: 'Set-up steps',
    stepHeading: 'Step {n}: {title}',
    steps: {
      details: {
        title: 'Organisation details',
        body: 'Check the name, country and time zone of your organisation. The name appears in the app, in emails to your team and on printed labels.',
        save: 'Save and continue',
      },
      currency: {
        title: 'Currency',
        body: 'Choose the currency you buy things in. New costs and imports use it unless you say otherwise. Amounts you already entered keep their own currency.',
        save: 'Save and continue',
      },
      team: {
        title: 'Invite your team',
        body: 'Invite the people who will look after your assets. Each person gets an email with a link to choose their password.',
        invite: 'Invite a teammate',
        manage: 'Open Users and roles',
      },
      import: {
        title: 'Import your spreadsheet',
        body: 'Already keep a list of your equipment? Import it from a CSV or Excel file. The import shows you a preview and changes nothing until you confirm.',
        start: 'Start an import',
        template: 'The first screen of the import offers a template to fill in.',
        haveAssets: 'You already have assets in the app.',
      },
      labels: {
        title: 'Print your first labels',
        body: 'Print QR labels for your assets and stick them on. Then anyone can scan an item with the phone app to see what it is and who has it.',
        open: 'Choose assets to label',
        how: 'On the Assets page, tick the assets, then choose Print labels.',
        printed: 'Your first labels were printed on {date}.',
        noAssets: 'Add or import some assets first, then print their labels.',
      },
    },
  },
  setupCard: {
    title: 'Finish setting up {name}',
    body: 'A few short steps: your details, currency, team, spreadsheet and first labels.',
    continue: 'Continue set-up',
    start: 'Start set-up',
    hide: 'Hide',
    hideLabel: 'Hide the set-up guide',
  },
  organisationEdit: {
    name: 'Organisation name',
    nameRequired: 'Enter the name of your organisation.',
    nameTooLong: 'Use at most 200 characters.',
    currency: 'Currency of costs',
    currencyHint: 'Used for new costs and imports.',
    timeZone: 'Organisation time zone',
    timeZoneHint: 'Sets what is due today or overdue.',
    language: 'Default language',
    languageHint: 'For the app, the emails and the invoices.',
    locale: 'Default date and number format',
    localeHint: 'Also used for imports and exports.',
    /**
     * 0.8.2: the groups of Settings > Organisation (and of the set-up guide's first steps). Each heading has one short
     * line; the longer explanations are behind an "i" button (InfoTip) with a link to the user guide.
     */
    region: {
      heading: 'Region and time',
      description: 'Applies to everyone in the organisation.',
      about: 'More about region and time',
      zone: 'The organisation time zone decides what is due today or overdue, which days a report covers, and when the daily reminder emails arrive: at about 08:00 there.',
      financialYear:
        'The financial year is used for "Depreciated this financial year" and for the financial-year periods in Reports. It starts in April in India and the UK, in July in Australia and in January in most countries.',
      personal:
        "Each person can still see times in their own time zone. Due dates stay the organisation's days.",
    },
    defaults: {
      heading: 'Defaults for people',
      description: 'Each person can change these for themselves in Account > Preferences.',
      about: 'More about the defaults for people',
      text: 'The language is used for the app, the emails and the invoices; the format decides how dates and numbers are written. Both apply to everyone who has not chosen their own. Stored data never changes.',
    },
    money: {
      heading: 'Money',
      about: 'More about the currency of costs',
      text: 'Changing the currency converts nothing: amounts already entered keep their own currency.',
      billing:
        'Who pays for the plan, and from which country, is set in Settings > Plan and billing.',
    },
    learnMore: 'Learn more in the guide',
    save: 'Save',
    saved: 'Organisation saved',
    loadFailed: 'We could not load the organisation settings.',
    changedElsewhere:
      'Someone else changed the organisation meanwhile. We loaded their version; check it and save again.',
  },
} as const;
