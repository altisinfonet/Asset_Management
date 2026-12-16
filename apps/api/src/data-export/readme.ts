import { AUDIT_WINDOW_DAYS, EXPORTED_TABLES, NOT_EXPORTED } from './catalogue.js';

/** The README.md at the top of a data-export archive (M4-SHA-02, ED-63). Plain English, no internals. */
export function readme(input: {
  organisation: string;
  createdAt: Date;
  appVersion: string;
  counts: Readonly<Record<string, number>>;
  customFieldKeys: readonly string[];
}): string {
  const lines: string[] = [];
  const at = input.createdAt.toISOString().replace('T', ' ').slice(0, 16);
  lines.push(
    `# Data export of ${input.organisation || 'your organisation'}`,
    '',
    `Created ${at} UTC by Asset Tracker ${input.appVersion}. This archive holds everything your organisation keeps in`,
    'Asset Tracker, as spreadsheets (CSV), as one JSON document, and the original files and pictures.',
    '',
    '## What is in it',
    '',
    '| Path | What it is |',
    '| --- | --- |',
    '| `README.md` | This file. |',
    '| `manifest.json` | Format and schema versions, app version, when it was made, the number of rows of every file, the columns. |',
    '| `data/<name>.csv` | One file per kind of record, every column, one row per record (the list is below). |',
    '| `data.json` | The same records as one JSON document: `entities.<name>` is the list of the rows of `data/<name>.csv`, with exact values (numbers, true/false, lists, nested settings). |',
    '| `import/*.csv` | Locations, departments, people and assets in the layout of the import wizard, ready to import into a new organisation. |',
    '| `files/<id>/<name>` | The original of every file and picture (the `file` column of `data/attachments.csv` gives the path). A file missing from the storage, or changed after its virus scan, is left out and listed in `manifest.json` (`files.missing`, `files.changed`). |',
    '',
    '## The records (`data/`)',
    '',
    '| File | Rows | What it is |',
    '| --- | ---: | --- |',
  );
  for (const t of EXPORTED_TABLES) {
    lines.push(`| \`data/${t.file}.csv\` | ${input.counts[t.file] ?? 0} | ${t.description} |`);
  }
  lines.push(
    '',
    'Records refer to each other by `id` (for example `category_id` in `assets.csv` is an `id` in `categories.csv`).',
    'Dates and times are ISO 8601 (`2026-03-07`, `2026-03-07T09:30:00.123+00:00`). Amounts are in minor units',
    '(`purchase_cost_minor` 12345 with `currency` EUR is 123.45 EUR). Archived records are included (`archived_at` is set).',
    `The audit log covers the last ${AUDIT_WINDOW_DAYS} days.`,
    '',
    'CSV files are UTF-8 with a byte order mark (Excel opens them with the right characters), comma separated, with',
    'a header row. A text cell that starts with `=`, `+`, `-` or `@` begins with an apostrophe so that a spreadsheet',
    'never runs it as a formula; the importer removes that apostrophe again. Lists and settings appear as JSON text in',
    'a CSV cell; `data.json` has them as real JSON.',
    '',
    '## Importing into a new organisation',
    '',
    'Use **Import** in the new organisation with the files of `import/`, in this order:',
    '',
    '1. `import/locations.csv` (locations; parents come before their children)',
    '2. `import/departments.csv`',
    '3. `import/people.csv`',
    '4. `import/assets.csv` (categories, manufacturers, models and vendors are created by name as needed; status names',
    '   must match a status label of the new organisation; the asset is checked out again to the person in `assigned_to`)',
    '',
    'Every column has the name of the importer field it belongs to, so the wizard maps the columns by itself.',
  );
  if (input.customFieldKeys.length > 0) {
    lines.push(
      `Create the custom fields first (Settings > Custom fields, as listed in \`data/custom_fields.csv\`): the asset file has a`,
      `\`cf:<key>\` column for each of ${input.customFieldKeys.map((k) => `\`${k}\``).join(', ')}.`,
    );
  }
  lines.push(
    '',
    'History (check-outs, moves, repairs, the audit log), stock of accessories and consumables, loaner pools, stocktakes,',
    'saved views, users and their roles are in `data/` and `data.json` but cannot be imported by the wizard. Files and',
    'pictures are in `files/`; attach them again where you need them.',
    '',
    '## What is not included',
    '',
    '- Passwords, two-factor secrets, recovery codes, sign-in sessions and tokens: never exported. People sign in to a new',
    '  system with new passwords.',
    '- Files that are not available: files still waiting for the virus scan or blocked by it, deleted files, and',
    '  spreadsheets uploaded for an import. Their details are still in `data/attachments.csv` (with an empty `file`).',
  );
  for (const [table, reason] of Object.entries(NOT_EXPORTED)) {
    lines.push(`- \`${table}\`: ${reason}`);
  }
  lines.push('');
  return lines.join('\n');
}
