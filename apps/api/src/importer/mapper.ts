import { CUSTOM_PREFIX, type EntityType, type FieldSpec, specOf } from './fields.js';
import type { ImportOptions, MappedRecord, Mapping, RowIssue } from './types.js';
import {
  type DateFormat,
  cellText,
  currencyHint,
  headerCurrency,
  parseDate,
  parseNumber,
  toMinor,
} from './values.js';

/** A mapped column resolved against the entity's field table. */
export interface ColumnPlan {
  index: number;
  target: string;
  /** The spec of a core field; `null` for a custom field. */
  spec: FieldSpec | null;
  /** Custom field key (without the `cf:` prefix). */
  custom?: string;
  dateFormat?: DateFormat;
  /** ED-41, a money column: the currency the user chose for its plain numbers (null = none); absent = not chosen. */
  chosenCurrency?: string | null;
  /** ED-41, a money column: the currency its header names (`Price (Rs)` is INR), or null. */
  headerCurrency?: string | null;
}

/**
 * The columns of a mapping that point at a known target (unknown targets are reported by `checkMapping`).
 * A money column also carries the currency the user chose for it and the one its header names (ED-41);
 * `baseCurrency` decides what "Rs" and "$" in a header are (a rupee or dollar organisation keeps its own).
 */
export function planColumns(
  entity: EntityType,
  mapping: Partial<Mapping>,
  headers: readonly (string | null | undefined)[] = [],
  baseCurrency?: string,
): ColumnPlan[] {
  const out: ColumnPlan[] = [];
  for (const col of mapping.columns ?? []) {
    if (!col.target) continue;
    if (col.target.startsWith(CUSTOM_PREFIX)) {
      out.push({
        index: col.index,
        target: col.target,
        spec: null,
        custom: col.target.slice(CUSTOM_PREFIX.length),
        ...(col.date_format ? { dateFormat: col.date_format } : {}),
      });
      continue;
    }
    const spec = specOf(entity, col.target);
    if (spec) {
      out.push({
        index: col.index,
        target: col.target,
        spec,
        ...(col.date_format ? { dateFormat: col.date_format } : {}),
        ...(spec.kind === 'money'
          ? {
              ...(col.currency !== undefined ? { chosenCurrency: col.currency } : {}),
              headerCurrency: headerCurrency(headers[col.index] ?? '', baseCurrency),
            }
          : {}),
      });
    }
  }
  return out;
}

/** Problems with a mapping that make a dry run pointless (unknown or repeated targets, missing essentials). */
export function checkMapping(
  entity: EntityType,
  mapping: Partial<Mapping>,
  options: Pick<ImportOptions, 'defaults'>,
  customKeys: ReadonlySet<string>,
  headerCount: number | null,
): RowIssue[] {
  const issues: RowIssue[] = [];
  const seen = new Map<string, number>();
  for (const col of mapping.columns ?? []) {
    if (headerCount !== null && col.index >= headerCount) {
      issues.push({
        field: null,
        code: 'column',
        message: `Column ${col.index + 1} is not in the file.`,
      });
    }
    if (!col.target) continue;
    const isCustom = col.target.startsWith(CUSTOM_PREFIX);
    if (isCustom && entity !== 'asset') {
      issues.push({
        field: col.target,
        code: 'target',
        message: 'Custom fields can only be imported into assets.',
      });
    } else if (isCustom && !customKeys.has(col.target.slice(CUSTOM_PREFIX.length))) {
      issues.push({
        field: col.target,
        code: 'target',
        message: `There is no custom field "${col.target.slice(CUSTOM_PREFIX.length)}".`,
      });
    } else if (!isCustom && !specOf(entity, col.target)) {
      issues.push({
        field: col.target,
        code: 'target',
        message: `"${col.target}" is not a field of ${entity} imports.`,
      });
    }
    if (col.currency !== undefined && (isCustom || specOf(entity, col.target)?.kind !== 'money')) {
      issues.push({
        field: col.target,
        code: 'target',
        message: `Only the column mapped to Purchase cost can have a currency (column ${col.index + 1}).`,
      });
    }
    if (seen.has(col.target)) {
      issues.push({
        field: col.target,
        code: 'duplicate',
        message: `Two columns (${seen.get(col.target)! + 1} and ${col.index + 1}) are mapped to ${col.target}.`,
      });
    }
    seen.set(col.target, col.index);
  }
  const consts = (mapping as { constants?: Record<string, string> }).constants ?? {};
  const has = (k: string) => seen.has(k) || k in consts;
  switch (entity) {
    case 'asset':
      if (!has('category') && !options.defaults.category) {
        issues.push({
          field: 'category',
          code: 'required',
          message: 'Map a column to Category, or choose a default category.',
        });
      }
      if (!has('asset_tag') && !has('serial') && !has('name') && !has('external_id')) {
        issues.push({
          field: null,
          code: 'required',
          message:
            'Map at least one of asset tag, serial number, name or external id so rows can be told apart.',
        });
      }
      break;
    case 'person':
      if (!has('display_name') && !(has('first_name') || has('last_name')) && !has('email')) {
        issues.push({
          field: 'display_name',
          code: 'required',
          message: 'Map a column to Name (or First/Last name, or Email).',
        });
      }
      break;
    case 'location':
      if (!has('name') && !has('path')) {
        issues.push({
          field: 'name',
          code: 'required',
          message: 'Map a column to Name or to Full path.',
        });
      }
      break;
    case 'department':
      if (!has('name'))
        issues.push({ field: 'name', code: 'required', message: 'Map a column to Name.' });
      break;
    // M5-LIC-04
    case 'license':
      if (!has('name'))
        issues.push({ field: 'name', code: 'required', message: 'Map a column to Product.' });
      if (!has('seats'))
        issues.push({ field: 'seats', code: 'required', message: 'Map a column to Seats.' });
      break;
    case 'license_seat':
      if (!has('license'))
        issues.push({ field: 'license', code: 'required', message: 'Map a column to Licence.' });
      if (!has('assigned_to') && !has('asset'))
        issues.push({
          field: 'assigned_to',
          code: 'required',
          message: 'Map a column to Person or to Asset (who gets each seat).',
        });
      break;
  }
  return issues;
}

const REF_TARGETS = new Set([
  'category',
  'manufacturer',
  'model',
  'status',
  'location',
  'department',
  'vendor',
  'assigned_to',
  'manager',
]);

export interface MapContext {
  columns: readonly ColumnPlan[];
  options: ImportOptions;
  baseCurrency: string;
  /** Texts for targets without a column (`mapping.constants`). */
  constants?: Record<string, string>;
}

/**
 * A summary line at the foot of a spreadsheet ("TOTAL ITEMS: 120", "Grand total 58,000"): exactly one
 * non-empty cell, which starts with total / subtotal / grand total / sum / count and holds a number.
 * Returns that cell, or null. Such a row is skipped by the dry run with its own reason (ED-36) instead of
 * failing on whatever field it lacks.
 */
export function summaryRowText(cells: readonly string[]): string | null {
  const filled = cells.map((c) => cellText(c)).filter((c) => c !== '');
  if (filled.length !== 1) return null;
  const text = filled[0]!;
  if (text.length > 120 || !/\d/.test(text)) return null;
  return /^(?:grand\s+|sub\s*-?\s*)?(?:totals?|sum|count)\b/i.test(text) ? text : null;
}

/** Where the currency of one cost came from (ED-41), highest first. */
export type CurrencySource =
  'cell' | 'column' | 'chosen' | 'constant' | 'option' | 'header' | 'base';

/**
 * The currency of one purchase cost (ED-41), highest first:
 * 1. a currency in the cell itself (`₹ 58,000`, `Rs.44000/-`, `$1,200`, `EUR 12`);
 * 2. the row's mapped Currency column;
 * 3. a fixed currency set in the wizard: the one chosen beside Purchase cost (`chosen`, a code), else a fixed
 *    Currency value (`mapping.constants.currency`), else the import's Default currency option;
 * 4. the currency the cost column's header names (`Price (Rs)`), unless the user chose one, or chose none
 *    (`chosen: null`, "Use the organisation's currency");
 * 5. the organisation's base currency.
 * Levels 3 to 5 are the currency of the column's plain numbers; "Rs" and "$" in a cell take it when it is a
 * rupee or a dollar. Amounts are never converted.
 */
export function costCurrency(input: {
  cell: string;
  column: string | null;
  chosen: string | null | undefined;
  constant: string | null;
  option: string | null;
  header: string | null;
  base: string;
}): { currency: string; source: CurrencySource } {
  const up = (s: string | null | undefined) => (s ? s.trim().toUpperCase() : null);
  const plain: { currency: string; source: CurrencySource } = up(input.chosen)
    ? { currency: up(input.chosen)!, source: 'chosen' }
    : up(input.constant)
      ? { currency: up(input.constant)!, source: 'constant' }
      : up(input.option)
        ? { currency: up(input.option)!, source: 'option' }
        : input.chosen === undefined && input.header
          ? { currency: input.header, source: 'header' }
          : { currency: input.base, source: 'base' };
  const inCell = currencyHint(input.cell, up(input.column) ?? plain.currency);
  if (inCell) return { currency: inCell, source: 'cell' };
  if (up(input.column)) return { currency: up(input.column)!, source: 'column' };
  return plain;
}

/** One row of cells -> the typed record and the problems with the cells themselves. */
export function mapRow(
  cells: readonly string[],
  ctx: MapContext,
): { record: MappedRecord; issues: RowIssue[] } {
  const record: MappedRecord = { f: {}, r: {}, c: {}, b: [] };
  const issues: RowIssue[] = [];
  const bad = (field: string, message: string, code: string) =>
    issues.push({ field, message, code });
  let costAmount: number | null = null;
  let costText: string | null = null;
  let costColumn: ColumnPlan | null = null;

  for (const col of ctx.columns) {
    const text = cellText(cells[col.index]);
    if (text === '') {
      record.b.push(col.target);
      continue;
    }
    if (col.custom !== undefined) {
      record.c[col.custom] = text;
      continue;
    }
    const spec = col.spec!;
    switch (spec.kind) {
      case 'text':
      case 'long_text':
        record.f[spec.key] = text;
        break;
      case 'email':
        record.f[spec.key] = text.toLowerCase();
        break;
      case 'ref':
      case 'path':
        // a reference is resolved later; the `path` / `parent_path` of a location import are plain text
        if (spec.ref) record.r[spec.key] = text.replace(/\s+/g, ' ');
        else record.f[spec.key] = text;
        break;
      case 'integer':
      case 'number': {
        const n = parseNumber(text, ctx.options.number_format);
        if (!n.ok) bad(spec.key, `${spec.label} ${n.message}`, n.code);
        else if (spec.kind === 'integer' && !Number.isInteger(n.value))
          bad(spec.key, `${spec.label} must be a whole number`, 'integer');
        else record.f[spec.key] = n.value;
        break;
      }
      case 'date': {
        const d = parseDate(text, col.dateFormat ?? ctx.options.date_format);
        if (!d.ok) bad(spec.key, `${spec.label}: ${d.message}`, d.code);
        else record.f[spec.key] = d.value;
        break;
      }
      case 'money': {
        const n = parseNumber(text, ctx.options.number_format);
        if (!n.ok) bad(spec.key, `${spec.label} ${n.message}`, n.code);
        else {
          costAmount = n.value;
          costText = text;
          costColumn = col;
        }
        break;
      }
      case 'enum': {
        const hit = spec.values!.find((v) => v === text.toLowerCase());
        if (!hit)
          bad(
            spec.key,
            `${spec.label} must be one of ${spec.values!.join(', ')} (got "${text.slice(0, 40)}")`,
            'enum',
          );
        else record.f[spec.key] = hit;
        break;
      }
    }
  }

  // the row's own Currency cell, before a fixed value (`constants.currency`) fills an empty one
  const columnCurrency = typeof record.f.currency === 'string' ? record.f.currency : null;
  for (const [target, text] of Object.entries(ctx.constants ?? {})) {
    if (record.r[target] !== undefined || record.f[target] !== undefined) continue;
    if (target.startsWith(CUSTOM_PREFIX)) record.c[target.slice(CUSTOM_PREFIX.length)] ??= text;
    else if (REF_TARGETS.has(target)) record.r[target] = text;
    else record.f[target] = text;
  }

  if (costAmount !== null) {
    const { currency } = costCurrency({
      cell: costText ?? '',
      column: columnCurrency,
      chosen: costColumn?.chosenCurrency,
      constant: ctx.constants?.currency ?? null,
      option: ctx.options.default_currency ?? null,
      header: costColumn?.headerCurrency ?? null,
      base: ctx.baseCurrency,
    });
    if (!/^[A-Z]{3}$/.test(currency)) {
      bad('currency', `"${currency.slice(0, 20)}" is not a three-letter currency code`, 'currency');
    } else {
      const minor = toMinor(costAmount, currency);
      if (!minor.ok) bad('purchase_cost', `Purchase cost ${minor.message}`, minor.code);
      else record.f.purchase_cost = { amount_minor: minor.value, currency };
    }
  }
  delete record.f.currency;
  return { record, issues };
}
