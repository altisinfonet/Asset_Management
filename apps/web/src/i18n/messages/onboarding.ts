/**
 * English messages of the first-run set-up guide (M4-TOPS-03, ED-60): the guide in Settings, the
 * dashboard card and the editable name and currency of Settings > Organisation.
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
        body: 'Check the name of your organisation and its time zone. The name appears in the app, in emails to your team and on printed labels; the time zone sets what "today" and "overdue" mean and when the daily reminders arrive.',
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
    currency: 'Currency',
    currencyHint:
      'New costs and imports use this currency. Amounts already entered are not converted.',
    save: 'Save',
    saved: 'Organisation saved',
    loadFailed: 'We could not load the organisation settings.',
    changedElsewhere:
      'Someone else changed the organisation meanwhile. We loaded their version; check it and save again.',
  },
} as const;
