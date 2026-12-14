/**
 * English messages of the time zones (ED-84): the organisation's zone in Settings > Organisation and the set-up
 * guide, the person's own zone on the Account page.
 */
export const timeZoneMessages = {
  timeZone: {
    label: 'Time zone',
    placeholder: 'Search, for example Kolkata or London',
    empty: 'No time zone matches.',
    organisationHint:
      "The organisation's day follows this zone: what is due today or overdue, the days of reports and the daily reminder emails, which arrive at about 08:00 there.",
    invalid: 'Choose a time zone from the list.',
    account: {
      heading: 'Time zone',
      description:
        'Times in the app and in emails to you are shown in this zone. Due dates are days of the organisation and do not change.',
      sameAsOrganisation: 'Same as the organisation ({zone})',
      save: 'Save time zone',
      saved: 'Time zone saved',
      saveFailed: 'We could not save your time zone. Try again.',
      current: 'Times are shown in {zone}.',
    },
  },
} as const;
