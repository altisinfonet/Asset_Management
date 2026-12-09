import { normKey, type ValueEntry, type ValueMap } from '../../importer/index.js';
import { type Obj, costText, day, isObj, num, ref, text } from './objects.js';

/**
 * Snipe-IT objects -> the rows of the run's child imports (M5-SNIPE-02, ED-71). Each record type becomes one import
 * of the M2 importer (source `snipeit`) with fixed headers, a fixed mapping and a value map, so its dry run and its
 * commit are the M2 machinery's: the same validation, the same services, the same row report.
 *
 * References between objects are written as opaque texts ("snipeit:user:12") that the value map resolves:
 *  - at the PREVIEW (the run's dry run, nothing imported yet) to the record a previous run created (the crosswalk),
 *    else to "create it" under the source name, so a row that needs a model, location or person the migration will
 *    create is planned like any other row ("Will create ...");
 *  - at the COMMIT (each stage after the stages before it) to the ids the earlier stages created: exact.
 * A status label that does not exist yet is shown in the preview with the organisation's label of the same type.
 */

export type Mode = 'preview' | 'commit';

export interface Reason {
  code: string;
  message: string;
}

/** What the builders know: the staged objects by type and id, and the crosswalk. */
export interface Source {
  records: Map<string, Map<string, Obj>>;
  /** The record of ours a Snipe-IT object maps to (`type`, Snipe-IT id), or undefined. */
  crosswalk(type: string, id: string): string | undefined;
  mode: Mode;
  /** Live status labels of the organisation (preview of labels the run would create). */
  statuses: Array<{ id: string; name: string; state_type: string; is_default: boolean }>;
  /** Live custom field definitions (key, type, options), by key. */
  customDefs: Map<string, { key: string; data_type: string; options: string[] }>;
  /** Snipe-IT field db column -> our custom field key (crosswalk or the key the catalogue stage uses). */
  customKeyOf(dbColumn: string): string | undefined;
  /** Where a custom field key has a definition: organisation-wide, or the categories (our ids) that have one. */
  customScope(key: string): { global: boolean; categories: ReadonlySet<string> } | undefined;
  /** Our asset category of a Snipe-IT category: the crosswalk, else one of the same name; undefined: not there yet. */
  categoryOf(snipeId: string | undefined, name: string | undefined): string | undefined;
}

export interface ChildSpec {
  entity: 'location' | 'person' | 'asset' | 'license' | 'license_seat';
  headers: string[];
  /** `{ columns: [{ index, target }] }`. */
  mapping: { columns: Array<{ index: number; target: string | null }> };
  options: Record<string, unknown>;
  valueMap: ValueMap;
  rows: Array<{ ext: string; raw: string[] }>;
  /** Objects left out or changed on the way, by Snipe-IT id. */
  reasons: Array<Reason & { ext: string }>;
}

const records = (s: Source, type: string): Map<string, Obj> => s.records.get(type) ?? new Map();

/** The record type -> the opaque reference text of its objects. */
export const refText = (type: string, id: string): string => `snipeit:${type}:${id}`;

function entryFor(
  s: Source,
  type: string,
  id: string,
  name: string | undefined,
): ValueEntry | undefined {
  const mine = s.crosswalk(type, id);
  if (mine) return { id: mine };
  if (s.mode === 'commit') return { skip: true };
  return name ? { create: true, name: name.slice(0, 200) } : { skip: true };
}

/** Adds the value-map entry of a reference and returns the cell text ('' when there is none). */
function refCell(
  s: Source,
  vm: ValueMap,
  kind: string,
  type: string,
  id: string | undefined,
  name: string | undefined,
): string {
  if (!id) return '';
  const cell = refText(type, id);
  const entry = entryFor(s, type, id, name);
  if (!entry) return '';
  (vm[kind] ??= {})[normKey(cell)] = entry;
  return cell;
}

/** A name a location path can hold (`>`, `/`, `\`, `|` separate the parts of a path). */
export const pathPart = (name: string): string =>
  name
    .replace(/[>/\\|›»]+/g, '-')
    .trim()
    .slice(0, 200);

/** The full path of a Snipe-IT location (`HQ > Floor 2`), from its parents. */
export function locationPath(s: Source, id: string): string | undefined {
  const all = records(s, 'locations');
  const parts: string[] = [];
  let cur: Obj | undefined = all.get(id);
  const seen = new Set<string>();
  while (cur && parts.length < 20) {
    const curId = text(cur, 'id') ?? '';
    if (seen.has(curId)) break;
    seen.add(curId);
    const name = text(cur, 'name');
    if (!name) break;
    parts.unshift(pathPart(name));
    const parent = ref(cur, 'parent');
    cur = parent ? all.get(parent.id) : undefined;
  }
  return parts.length > 0 ? parts.join(' > ') : undefined;
}

const COMMON = {
  date_format: 'iso',
  number_format: 'dot',
  blank_cells: 'ignore',
  detect_changes: true,
};

function child(
  entity: ChildSpec['entity'],
  columns: Array<[string, string | null]>,
  options: Record<string, unknown>,
): ChildSpec {
  return {
    entity,
    headers: columns.map(([h]) => h),
    mapping: { columns: columns.map(([, target], index) => ({ index, target })) },
    options: { ...COMMON, ...options },
    valueMap: {},
    rows: [],
    reasons: [],
  };
}

// --------------------------------------------------------------------------------------- locations

export function buildLocations(s: Source): ChildSpec {
  const spec = child(
    'location',
    [
      ['Snipe-IT id', null],
      ['Path', 'path'],
      ['Address', 'address_line1'],
      ['Address 2', 'address_line2'],
      ['City', 'city'],
      ['State', 'region'],
      ['Zip', 'postal_code'],
      ['Country', 'country'],
    ],
    { on_match: 'update', references: { location: 'create' }, location_kind: 'other' },
  );
  const rows: Array<{ ext: string; raw: string[]; depth: number }> = [];
  for (const [id, o] of records(s, 'locations')) {
    const path = locationPath(s, id);
    if (!path) {
      spec.reasons.push({ ext: id, code: 'no-name', message: 'A location without a name.' });
      continue;
    }
    const country = text(o, 'country');
    rows.push({
      ext: id,
      depth: path.split(' > ').length,
      raw: [
        id,
        path,
        text(o, 'address') ?? '',
        text(o, 'address2') ?? '',
        text(o, 'city') ?? '',
        text(o, 'state') ?? '',
        text(o, 'zip') ?? '',
        country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : '',
      ],
    });
  }
  // parents first
  rows.sort((a, b) => a.depth - b.depth || Number(a.ext) - Number(b.ext));
  spec.rows = rows.map(({ ext, raw }) => ({ ext, raw }));
  return spec;
}

// ------------------------------------------------------------------------------------------ people

/**
 * Users -> people, never logins (ED-71): no account, no password, no role. A user without an email address and
 * without an employee number is matched on later runs by the Snipe-IT user name, kept as the employee number.
 */
export function buildPeople(s: Source): ChildSpec {
  const spec = child(
    'person',
    [
      ['Snipe-IT id', null],
      ['Name', 'display_name'],
      ['First name', 'first_name'],
      ['Last name', 'last_name'],
      ['Email', 'email'],
      ['Employee number', 'employee_ref'],
      ['Phone', 'phone'],
      ['Job title', 'job_title'],
      ['Department', 'department'],
      ['Location', 'location'],
      ['Notes', 'notes'],
    ],
    {
      on_match: 'update',
      references: { department: 'create', location: 'create' },
    },
  );
  for (const [id, o] of records(s, 'users')) {
    const first = text(o, 'first_name');
    const last = text(o, 'last_name');
    const name =
      text(o, 'name') ?? ([first, last].filter(Boolean).join(' ') || text(o, 'username'));
    const email = text(o, 'email');
    const validEmail = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
    if (email && !validEmail)
      spec.reasons.push({
        ext: id,
        code: 'email-dropped',
        message: `The email "${email.slice(0, 80)}" is not valid; imported without it.`,
      });
    const employee =
      text(o, 'employee_num', 'employee_number') ?? (!validEmail ? text(o, 'username') : undefined);
    if (!name && !validEmail) {
      spec.reasons.push({
        ext: id,
        code: 'no-name',
        message: 'A user without a name or email address.',
      });
      continue;
    }
    const dept = ref(o, 'department');
    const loc = ref(o, 'location');
    spec.rows.push({
      ext: id,
      raw: [
        id,
        name ?? '',
        first ?? '',
        last ?? '',
        validEmail ?? '',
        employee ?? '',
        text(o, 'phone', 'mobile') ?? '',
        text(o, 'jobtitle', 'job_title') ?? '',
        refCell(s, spec.valueMap, 'department', 'departments', dept?.id, dept?.name),
        loc
          ? refCell(s, spec.valueMap, 'location', 'locations', loc.id, locationPath(s, loc.id))
          : '',
        text(o, 'notes') ?? '',
      ],
    });
  }
  return spec;
}

/** The person cell of a user reference (asset assignee, seat holder). */
function personCell(s: Source, vm: ValueMap, userId: string): string {
  const u = records(s, 'users').get(userId);
  const email = text(u, 'email');
  const name =
    email ??
    text(u, 'employee_num') ??
    text(u, 'name') ??
    ([text(u, 'first_name'), text(u, 'last_name')].filter(Boolean).join(' ') || undefined);
  return refCell(s, vm, 'person', 'users', userId, name);
}

// ------------------------------------------------------------------------------------------ assets

const STATE_OF: Record<string, string> = {
  deployable: 'deployable',
  pending: 'pending',
  undeployable: 'undeployable',
  archived: 'archived',
};

/** The status label cell of an asset: an exact id at commit; in the preview, the label of that name or type. */
function statusCell(s: Source, vm: ValueMap, id: string | undefined): string {
  if (!id) return '';
  const cell = refText('status_labels', id);
  const key = normKey(cell);
  const mine = s.crosswalk('status_labels', id);
  if (mine) {
    (vm.status ??= {})[key] = { id: mine };
    return cell;
  }
  const label = records(s, 'status_labels').get(id);
  const name = text(label, 'name');
  const byName = name ? s.statuses.find((x) => normKey(x.name) === normKey(name)) : undefined;
  const type = STATE_OF[text(label, 'type', 'status_type') ?? ''] ?? 'deployable';
  const stand =
    byName ??
    s.statuses.find((x) => x.state_type === type && x.is_default) ??
    s.statuses.find((x) => x.state_type === type) ??
    s.statuses.find((x) => x.is_default);
  if (s.mode === 'preview' && stand) (vm.status ??= {})[key] = { id: stand.id };
  else (vm.status ??= {})[key] = { skip: true };
  return cell;
}

/** A custom field value our definition accepts, else undefined (the value is dropped with a reason). */
export function customValue(
  def: { data_type: string; options: string[] },
  value: string,
): string | undefined {
  const v = value.trim();
  if (v === '') return undefined;
  switch (def.data_type) {
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(v.replace(',', '.')) ? v.replace(',', '.') : undefined;
    case 'date': {
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
      return m ? m[1] : undefined;
    }
    case 'boolean': {
      const t = v.toLowerCase();
      if (['1', 'true', 'yes', 'y', 'on'].includes(t)) return 'true';
      if (['0', 'false', 'no', 'n', 'off'].includes(t)) return 'false';
      return undefined;
    }
    case 'select':
      return def.options.some((o) => normKey(o) === normKey(v))
        ? def.options.find((o) => normKey(o) === normKey(v))
        : undefined;
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : undefined;
    case 'url':
      return /^https?:\/\/\S+$/i.test(v) ? v : undefined;
    case 'long_text':
      return v.slice(0, 10000);
    default:
      return v.length <= 2000 ? v : undefined;
  }
}

/** The Snipe-IT category of an asset: its own, else its model's. */
function assetCategory(s: Source, o: Obj): { id: string; name: string | undefined } | undefined {
  const model = ref(o, 'model');
  const modelRec = model ? records(s, 'models').get(model.id) : undefined;
  return ref(o, 'category') ?? ref(modelRec, 'category');
}

/** Does a definition of the custom field `key` apply to an asset of our category `categoryId`? */
function fieldApplies(s: Source, key: string, categoryId: string | undefined): boolean {
  const scope = s.customScope(key);
  if (!scope || scope.global) return true;
  return categoryId !== undefined && scope.categories.has(categoryId);
}

/**
 * The custom fields the import must add to a category (ED-71, amendment 2026-12-09): a Snipe-IT field whose key is
 * already a field of OTHER categories (the organisation-wide field cannot be made then: one key per asset) and an
 * asset of a category without it has a value. By key: our category ids. Only categories that exist are named, so
 * the commit calls it after the categories stage.
 */
export function categoryFieldsToAdd(s: Source): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const o of records(s, 'assets').values()) {
    const cf = isObj(o.custom_fields) ? o.custom_fields : {};
    const cat = assetCategory(s, o);
    const target = s.categoryOf(cat?.id, cat?.name);
    if (!target) continue;
    for (const v of Object.values(cf)) {
      const col = text(v, 'field');
      if (!col || !text(v, 'value')) continue;
      const key = s.customKeyOf(col);
      if (!key || !s.customDefs.has(key) || fieldApplies(s, key, target)) continue;
      let set = out.get(key);
      if (!set) out.set(key, (set = new Set()));
      set.add(target);
    }
  }
  return out;
}

/**
 * Assets: matched on later runs by `external_source = snipeit` + `external_id` = the Snipe-IT id; updated, never
 * created twice. Checked out to a user = checked out to that person; to a location = at that location; to another
 * asset = not handed over (a reason). Custom field values go to our custom fields (the catalogue stage creates them).
 * ChromeOS devices synced by google2snipe are ordinary Snipe-IT assets: serial, model, and the Google values in
 * custom fields (org unit path, MAC address, OS version...), which arrive as custom fields here too. The org unit
 * path also names the asset's department, as in the Google Admin import (ED-29, ED-71: founder 2026-12-08):
 * `/Students/Grade 5` -> "Students / Grade 5", created when missing; the root unit `/` names none.
 * A value is never dropped without a reason: a field that exists only in other categories is added to the asset's
 * category before the commit (`categoryFieldsToAdd`); the dry run says so for each asset instead of a warning.
 */
export function buildAssets(s: Source): ChildSpec {
  // the custom field columns: every Snipe-IT field that has a definition of ours
  const fieldCols = new Map<string, string>(); // db column -> our key
  for (const o of records(s, 'assets').values()) {
    const cf = isObj(o.custom_fields) ? o.custom_fields : {};
    for (const v of Object.values(cf)) {
      const col = text(v, 'field');
      if (!col || fieldCols.has(col)) continue;
      const key = s.customKeyOf(col);
      if (key && s.customDefs.has(key)) fieldCols.set(col, key);
    }
  }
  const columns: Array<[string, string | null]> = [
    ['Snipe-IT id', 'external_id'],
    ['Asset tag', 'asset_tag'],
    ['Name', 'name'],
    ['Serial', 'serial'],
    ['Category', 'category'],
    ['Manufacturer', 'manufacturer'],
    ['Model', 'model'],
    ['Status', 'status'],
    ['Location', 'location'],
    ['Department', 'department'],
    ['Supplier', 'vendor'],
    ['Assigned to', 'assigned_to'],
    ['Purchase date', 'purchase_date'],
    ['Purchase cost', 'purchase_cost'],
    ['Order number', 'order_number'],
    ['Warranty end', 'warranty_end'],
    ['Notes', 'notes'],
    ...[...fieldCols.values()].map((key): [string, string] => [`cf:${key}`, `cf:${key}`]),
  ];
  const spec = child('asset', columns, {
    match_on: 'external_id',
    on_match: 'update',
    external_source: 'snipeit',
    assign: true,
    references: {
      category: 'create',
      manufacturer: 'create',
      model: 'create',
      vendor: 'create',
      location: 'create',
      department: 'create',
      person: 'must_exist',
      status: 'must_exist',
    },
  });
  const models = records(s, 'models');
  const vm = spec.valueMap;
  for (const [id, o] of records(s, 'assets')) {
    const model = ref(o, 'model');
    const modelRec = model ? models.get(model.id) : undefined;
    const category = ref(o, 'category') ?? ref(modelRec, 'category');
    const manufacturer = ref(o, 'manufacturer') ?? ref(modelRec, 'manufacturer');
    const status = ref(o, 'status_label');
    const location = ref(o, 'location') ?? ref(o, 'rtd_location');
    const supplier = ref(o, 'supplier');
    // assigned_to: { id, name, type: user | location | asset } (older answers: a user object without type)
    let assignee = '';
    const assigned = isObj(o.assigned_to) ? o.assigned_to : undefined;
    let locationId = location?.id;
    if (assigned) {
      const type = (text(assigned, 'type') ?? text(o, 'assigned_type') ?? 'user').toLowerCase();
      const aid = text(assigned, 'id');
      if (aid && type.includes('user')) assignee = personCell(s, vm, aid);
      else if (aid && type.includes('location')) locationId = aid;
      else if (aid)
        spec.reasons.push({
          ext: id,
          code: 'checked-out-to-asset',
          message:
            'Checked out to another asset in Snipe-IT; imported without the hand-over (assets are not checked out to assets on import).',
        });
    }
    let warranty = day(o, 'warranty_expires');
    const months = num(o, 'warranty_months');
    const purchased = day(o, 'purchase_date');
    if (!warranty && months && purchased) {
      const d = new Date(`${purchased}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + months);
      warranty = d.toISOString().slice(0, 10);
    }
    const cf = isObj(o.custom_fields) ? o.custom_fields : {};
    const target = s.categoryOf(category?.id, category?.name);
    const cfCells = [...fieldCols.entries()].map(([col, key]) => {
      const entry = Object.values(cf).find((v) => text(v, 'field') === col);
      const raw = text(entry, 'value');
      if (!raw) return '';
      if (!fieldApplies(s, key, target)) {
        // the field exists only in other categories (ED-71, amendment 2026-12-09)
        spec.reasons.push(
          s.mode === 'preview'
            ? {
                ext: id,
                code: 'custom-field-added',
                message:
                  "A custom field of this asset exists only in other categories here: the import adds it to the asset's category (same key, name and type) and keeps the value.",
              }
            : {
                ext: id,
                code: 'custom-value-not-imported',
                message: `The custom field ${key} could not be added to the category of this asset; the value "${raw.slice(0, 40)}" is not imported.`,
              },
        );
        return '';
      }
      const def = s.customDefs.get(key)!;
      const ok = customValue(def, raw);
      if (ok === undefined) {
        spec.reasons.push({
          ext: id,
          code: 'custom-value-dropped',
          message: `The value "${raw.slice(0, 40)}" of the custom field ${key} does not fit its type (${def.data_type}); left empty.`,
        });
        return '';
      }
      return ok;
    });
    spec.rows.push({
      ext: id,
      raw: [
        id,
        text(o, 'asset_tag') ?? '',
        text(o, 'name') ?? '',
        text(o, 'serial') ?? '',
        refCell(s, vm, 'category', 'categories', category?.id, category?.name),
        refCell(s, vm, 'manufacturer', 'manufacturers', manufacturer?.id, manufacturer?.name),
        refCell(s, vm, 'model', 'models', model?.id, model?.name),
        statusCell(s, vm, status?.id),
        locationId
          ? refCell(s, vm, 'location', 'locations', locationId, locationPath(s, locationId))
          : '',
        orgUnitDepartment(cf),
        refCell(s, vm, 'vendor', 'suppliers', supplier?.id, supplier?.name),
        assignee,
        purchased ?? '',
        costText(o, 'purchase_cost') ?? '',
        text(o, 'order_number') ?? '',
        warranty ?? '',
        text(o, 'notes') ?? '',
        ...cfCells,
      ],
    });
  }
  return spec;
}

/** The google2snipe org unit field, by its name or its db column (`Org Unit Path`, `_snipeit_org_unit_path_4`). */
const ORG_UNIT = /org[\s_]*unit|(^|[\s_])ou[\s_]*path/i;

/** The department an asset's org unit path names, the path's segments joined by " / " (empty: none). */
function orgUnitDepartment(cf: Obj): string {
  for (const [name, v] of Object.entries(cf)) {
    if (!ORG_UNIT.test(name) && !ORG_UNIT.test(text(v, 'field') ?? '')) continue;
    return (text(v, 'value') ?? '')
      .split('/')
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' / ')
      .slice(0, 200);
  }
  return '';
}

// ---------------------------------------------------------------------------------------- licences

export const LICENSE_KEY_HEADER = 'Licence key';

/** Licence names: Snipe-IT allows two licences of one name, our licence import matches by name. */
export function licenseNames(s: Source): Map<string, string> {
  const all = records(s, 'licenses');
  const count = new Map<string, number>();
  for (const o of all.values()) {
    const k = normKey(text(o, 'name'));
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const [id, o] of all) {
    const name = (text(o, 'name') ?? `Licence ${id}`).slice(0, 180);
    out.set(id, (count.get(normKey(name)) ?? 0) > 1 ? `${name} (Snipe-IT #${id})` : name);
  }
  return out;
}

/** Licences: matched by name on later runs and updated. The key comes decrypted from the staging by `keyOf`. */
export function buildLicenses(s: Source, keyOf: (id: string) => string | undefined): ChildSpec {
  const spec = child(
    'license',
    [
      ['Snipe-IT id', null],
      ['Name', 'name'],
      [LICENSE_KEY_HEADER, 'key'],
      ['Seats', 'seats'],
      ['Manufacturer', 'manufacturer'],
      ['Supplier', 'vendor'],
      ['Category', 'category'],
      ['Order number', 'order_number'],
      ['Purchase date', 'purchase_date'],
      ['Purchase cost', 'purchase_cost'],
      ['Expiration date', 'expiration_date'],
      ['Licensed to', 'licensed_to'],
      ['Notes', 'notes'],
    ],
    {
      on_match: 'update',
      references: { category: 'create', manufacturer: 'create', vendor: 'create' },
    },
  );
  const names = licenseNames(s);
  const vm = spec.valueMap;
  for (const [id, o] of records(s, 'licenses')) {
    const seats = num(o, 'seats') ?? 0;
    const category = ref(o, 'category');
    const manufacturer = ref(o, 'manufacturer');
    const supplier = ref(o, 'supplier');
    spec.rows.push({
      ext: id,
      raw: [
        id,
        names.get(id)!,
        keyOf(id) ?? '',
        String(Math.max(0, Math.min(1_000_000, Math.trunc(seats)))),
        refCell(s, vm, 'manufacturer', 'manufacturers', manufacturer?.id, manufacturer?.name),
        refCell(s, vm, 'vendor', 'suppliers', supplier?.id, supplier?.name),
        refCell(s, vm, 'category', 'categories', category?.id, category?.name),
        text(o, 'order_number', 'purchase_order') ?? '',
        day(o, 'purchase_date') ?? '',
        costText(o, 'purchase_cost') ?? '',
        day(o, 'expiration_date') ?? '',
        text(o, 'license_name', 'license_email') ?? '',
        text(o, 'notes') ?? '',
      ],
    });
  }
  return spec;
}

/** Seats held by a user or an asset (free seats are only counted). Created on the first run, then left alone. */
export function buildSeats(s: Source): ChildSpec {
  const spec = child(
    'license_seat',
    [
      ['Snipe-IT id', null],
      ['Licence', 'license'],
      ['Person', 'assigned_to'],
      ['Asset', 'asset'],
      ['Note', 'note'],
    ],
    { on_match: 'skip', references: { person: 'must_exist' } },
  );
  const names = licenseNames(s);
  const assets = records(s, 'assets');
  for (const [key, o] of records(s, 'license_seats')) {
    const licenseId = text(o, 'license_id') ?? key.split(':')[0]!;
    const name = names.get(licenseId);
    if (!name) continue;
    const user =
      ref(o, 'assigned_user') ?? (isObj(o.assigned_to) ? ref(o, 'assigned_to') : undefined);
    const asset = ref(o, 'assigned_asset');
    if (!user && !asset) continue; // a free seat
    let assetCell = '';
    if (!user && asset) {
      const a = assets.get(asset.id);
      assetCell = text(a, 'asset_tag') ?? text(a, 'serial') ?? '';
      if (!assetCell) {
        spec.reasons.push({
          ext: key,
          code: 'holder-not-imported',
          message: 'The seat is held by an asset that is not among the imported assets.',
        });
        continue;
      }
    }
    spec.rows.push({
      ext: key,
      raw: [
        key,
        name,
        user ? personCell(s, spec.valueMap, user.id) : '',
        assetCell,
        text(o, 'notes', 'note') ?? '',
      ],
    });
  }
  return spec;
}

/** The number of seats in use (held) among the staged seats, and free ones. */
export function seatCounts(s: Source): { held: number; free: number } {
  let held = 0;
  let free = 0;
  for (const o of records(s, 'license_seats').values()) {
    if (ref(o, 'assigned_user') || ref(o, 'assigned_asset') || isObj(o.assigned_to)) held++;
    else free++;
  }
  return { held, free };
}
