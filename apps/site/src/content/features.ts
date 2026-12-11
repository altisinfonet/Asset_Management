/**
 * The feature areas of the home and features pages. Only what is built (docs/FEATURES.md, state of 0.6.6); keep in
 * step with that page. `{product}` is replaced with the configured product name.
 */
export interface FeatureArea {
  id: string;
  title: string;
  /** One line for the home page. */
  short: string;
  /** The features page: what it does, in a few points. */
  points: readonly string[];
}

export const FEATURE_AREAS: readonly FeatureArea[] = [
  {
    id: 'register',
    title: 'Asset register',
    short:
      'Every device and item with its tag, serial, model, location, holder, photos and history.',
    points: [
      'Assets with tags, serials, models, categories and your own custom fields (text, numbers, dates, lists).',
      'Locations as a tree (site, building, room), people with or without a login, departments.',
      'A full history on every asset: who had it, where it was, what changed.',
      'Accessories and consumables by quantity, model stock with a minimum and a low-stock alert.',
      'Files and photos on assets, scanned for viruses before anyone can download them.',
      'Saved views, filters, sorting and CSV export of any list; a search across everything (Ctrl+K).',
    ],
  },
  {
    id: 'custody',
    title: 'Check-out and check-in by scanning',
    short:
      'Scan a label to lend, return or move a device, with an optional photo of its condition.',
    points: [
      'Check out to a person or a location, check in, transfer, mark lost and found, dispose.',
      'Scan with a USB barcode scanner or the camera on the web, or with the camera in the phone app.',
      'Photos at check-out and check-in, from the web or the phone.',
      'Due dates, with overdue items flagged on the dashboard.',
      'Double check-out is impossible, even when two people try at the same moment.',
    ],
  },
  {
    id: 'labels',
    title: 'Labels and QR codes',
    short: 'Print QR (and barcode) labels on common Avery sheets or a label printer.',
    points: [
      'Templates for US Letter and A4 sheets (Avery 5160, 5163, L7160, L7159 layouts) and single-label printers.',
      'Start on a partly used sheet; print for a selection, a filter or one asset.',
      'A scan of the label opens the asset straight away.',
    ],
  },
  {
    id: 'stocktake',
    title: 'Stocktake',
    short: 'Count a room or a whole site with the phone and settle what is missing or misplaced.',
    points: [
      'Count a room, a category or a saved filter, on the phone or the web.',
      'See what is expected, found, missing and unexpected as you scan.',
      'Finish by marking missing items lost or moving misplaced ones; export the variance.',
    ],
  },
  {
    id: 'loaners',
    title: 'Loaner pools',
    short: 'Run a loaner desk for laptops and tablets: lend and take back by scanning.',
    points: [
      'Pools of loaner devices with a desk screen for quick lending and returns.',
      'A dashboard of what is out and overdue, with reminders.',
      'A device under repair cannot be lent by mistake.',
    ],
  },
  {
    id: 'repairs',
    title: 'Repairs',
    short: 'Log a repair, follow it and close it; the device history keeps the record.',
    points: [
      'Log a repair with what happened, the vendor and the cost; close it when the device comes back.',
      'The device is set to not deployable while it is away and restored when the repair is complete.',
      'Repairs appear on the asset history and in the reports.',
    ],
  },
  {
    id: 'licences',
    title: 'Software licences',
    short: 'Record licences and seats, with expiry alerts and the key kept encrypted.',
    points: [
      'Licences with seats for people and devices that never exceed the licence.',
      'The licence key is stored encrypted, shown only to Administrators and Asset managers, and every view is audited.',
      'Expiry and warranty alerts; import licences and seats from a spreadsheet.',
    ],
  },
  {
    id: 'reports',
    title: 'Reports and dashboard',
    short: 'Standard reports, a dashboard and book value, exported to CSV or Excel.',
    points: [
      'Eleven standard reports with filters, chosen columns and sorting; export to CSV or XLSX.',
      'A dashboard with counts, status and utilisation charts and what needs attention.',
      'Depreciation and book value.',
    ],
  },
  {
    id: 'import',
    title: 'Import from spreadsheets and Snipe-IT',
    short: 'Bring your list in from CSV or Excel, Google Admin or a running Snipe-IT.',
    points: [
      'CSV and Excel import with templates, column matching, a dry run and an error report.',
      'Google Admin (ChromeOS) exports with the columns matched for you.',
      'The Snipe-IT importer moves everything from a running Snipe-IT, history and files optional, and can run again without duplicates.',
      'Export all your data as one zip at any time.',
    ],
  },
  {
    id: 'api',
    title: 'API and webhooks',
    short: 'A documented REST API and signed webhooks on every plan.',
    points: [
      'A REST API with API keys and chosen permissions, on every plan.',
      'Webhooks with signatures, a delivery log, replay and secret rotation.',
      'Developer documentation and a Postman collection.',
    ],
  },
  {
    id: 'audit',
    title: 'Audit log',
    short: 'Who changed what and when, with the before and after of every change.',
    points: [
      'Every change recorded with who, when and the before and after.',
      'Search and export the log; choose how long entries are kept (up to your plan).',
    ],
  },
  {
    id: 'roles',
    title: 'Roles and location scoping',
    short: 'Five built-in roles, and people limited to their own site.',
    points: [
      'Administrator, Asset manager, Technician, Auditor and Viewer.',
      'Give a role for one site only: that person sees and changes only that site (Starter and up).',
      'Two-step verification, with an organisation policy to require it.',
      'Grant our support team time-limited, read-only access when you ask for help, and see what they did.',
    ],
  },
];
