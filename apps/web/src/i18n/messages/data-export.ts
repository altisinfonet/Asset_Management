/**
 * English messages of Settings > Data export (M4-SHA-02, ED-63): the full export of the
 * organisation's data as one zip archive, its progress and the history of past exports.
 */
export const dataExportMessages = {
  dataExport: {
    title: 'Data export',
    description:
      'Download everything your organisation keeps here as one zip file: to keep a copy, to move to another system, or to answer a request for personal data.',
    included: {
      heading: 'What is in the file',
      summary: 'Show every part of the file',
      intro:
        'One zip file with a spreadsheet (CSV) for every kind of record, the same data as one JSON file, and the original files and pictures.',
      readme: 'README.md: what every file in the archive is.',
      manifest: 'manifest.json: versions and how many rows each file has.',
      data: 'data/: one CSV for each kind of record: assets with their custom fields, categories, manufacturers, models, status labels, vendors, locations, departments, people, users, roles, check-outs and loans, loaner pools, repairs, accessories, consumables, stock movements, stocktakes, saved views, attachments, notification rules and preferences, organisation settings, and the audit log of the last 365 days.',
      json: 'data.json: the same rows as one JSON file.',
      import:
        'import/: locations, departments, people and assets laid out for the Import wizard, to start a new organisation from them.',
      files: 'files/: the original files and pictures.',
    },
    excluded: {
      heading: 'Never in the file',
      body: 'Passwords, two-step verification secrets, recovery codes, sessions, API keys and invitations that were not accepted yet.',
    },
    kept: 'The file is kept for 7 days, then deleted. Only an organisation-wide Administrator can export, and every download is recorded in the audit log.',
    start: 'Export all data',
    started: 'Export started. We will notify you when the file is ready.',
    busy: 'An export is already being made. Wait for it to finish.',
    startFailed: 'We could not start the export.',
    current: {
      heading: 'Current export',
      queued: 'Waiting to start',
      running: 'Making the file',
      progress: 'Export progress',
      percent: '{percent}% done',
      phase: 'Writing {phase}',
      notify:
        'You can leave this page: we will send you a notification and an email when it is ready.',
    },
    readyTitle: 'Your data export is ready',
    readyBody: '{filename} ({size}). Download it from the history below within 7 days.',
    failedTitle: 'The data export failed',

    history: {
      heading: 'History',
      table: 'Data exports',
      empty: 'No exports yet.',
      loadFailed: 'We could not load the exports.',
      date: 'Requested',
      requestedBy: 'Requested by',
      status: 'Status',
      size: 'Size',
      contents: 'Contents',
      expires: 'Available until',
      actions: 'Actions',
      unknownUser: 'Unknown user',
      rows_one: '{count} row',
      rows_other: '{count} rows',
      filesCount_one: '{count} file',
      filesCount_other: '{count} files',
      deleted: 'Deleted after 7 days',
      download: 'Download',
      downloadNamed: 'Download the export of {date}',
      downloadFailed: 'We could not get the download link.',
    },
    status: {
      queued: 'Queued',
      running: 'Running',
      succeeded: 'Ready',
      failed: 'Failed',
      expired: 'Deleted',
    },
    organisationLink: 'Need a copy of all your data?',
    organisationLinkAction: 'Export it from Settings, Data export.',
  },
} as const;
