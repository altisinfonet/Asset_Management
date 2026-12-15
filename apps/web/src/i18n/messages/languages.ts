/**
 * English messages of languages and regional formats (ED-87): the pickers of Settings > Organisation, the set-up
 * guide, the Account page and the sign-in and sign-up pages, the import's format preview and the export's value
 * format, and the operator console's Languages page.
 */
export const languageMessages = {
  language: {
    label: 'Language',
    regionalFormat: 'Date and number format',
    beta: 'beta',
    sample: 'For example {date} and {number}',
    searchFormats: 'Search, for example India or Germany',
    noFormat: 'No format matches.',
    organisationLanguageHint:
      'The language of the app, the emails and the invoices for everyone who has not chosen their own.',
    organisationLocaleHint:
      'How dates and numbers are written for everyone who has not chosen their own, and the starting point of imports and exports. Stored data never changes.',
    onlyEnglish: 'More languages are coming. For now everything is in English.',
    sameAsOrganisation: 'Same as the organisation ({name})',
    /**
     * The first option of a person's date and number format ("Organisation: English (US)"), with the short name of
     * the organisation's format: under the label "Date and number format" it reads in full even on a phone.
     */
    organisationFormat: 'Organisation: {name}',
    account: {
      heading: 'Language and regional format',
      description:
        'The language of the app and of the emails to you, and how dates and numbers are written for you. Only how things are shown changes, never the data.',
      save: 'Save language and format',
      saved: 'Language and format saved',
      saveFailed: 'We could not save your language and format. Try again.',
      current: 'Dates and numbers look like this: {date}, {number}.',
    },
    suggestion: 'The usual date and number format in {country} is {format}.',
    useFormat: 'Use {format}',
    signIn: {
      label: 'Language',
    },
  },
  importFormats: {
    heading: 'How the file writes dates and numbers',
    fromOrganisation:
      'Chosen from your date and number format ({name}). Change it if the file is written another way.',
    previewHeading: 'This is how we read the file',
    previewDate: '{text} is read as {value}',
    previewNumber: '{text} is read as {value}',
    previewAmbiguous: '{text} can be a day or a month first: choose how the dates are written.',
    previewInvalid: '{text} is not a date in this format.',
    previewNotNumber: '{text} is not a number in this format.',
    noSamples: 'No dates or numbers to show from the first rows.',
  },
  exportFormats: {
    label: 'Dates and numbers',
    regional: 'Your format ({date}, {number})',
    iso: 'Machine format (ISO: {date}, {number})',
    hint: 'Your format opens well in a spreadsheet of your region. The machine format is best for other software and for importing again anywhere.',
  },
  operatorLanguages: {
    title: 'Languages',
    description:
      'Switch a language on when its translation is ready: customers can choose it at once, no app release is needed. Mark it beta while a native speaker has not reviewed it.',
    tableLabel: 'Languages',
    columns: { language: 'Language', available: 'Offered', beta: 'Beta', changed: 'Last change' },
    source: 'Source language: always on',
    availableFor: 'Offer {name}',
    betaFor: 'Show {name} as beta',
    never: 'Never changed',
    changed: '{when} by {who}',
    saved: '{name} updated',
    saveFailed: 'We could not change {name}. Try again.',
    loadFailed: 'We could not load the languages. Try again.',
  },
} as const;
