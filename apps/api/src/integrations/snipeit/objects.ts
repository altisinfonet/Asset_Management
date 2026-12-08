/**
 * The Snipe-IT object types the importer reads, in dependency order, with the public API endpoint of each
 * (M5-SNIPE-02, ED-71). Paths and field names follow Snipe-IT's published REST API reference; fields the reference
 * does not show are read defensively (several spellings, missing = empty).
 */

/** What a run can be asked to import (the `objects` of a run). */
export const SNIPE_OBJECTS = [
  'custom_fields',
  'status_labels',
  'suppliers',
  'companies',
  'categories',
  'manufacturers',
  'models',
  'departments',
  'locations',
  'users',
  'assets',
  'accessories',
  'consumables',
  'licenses',
  'maintenances',
] as const;
export type SnipeObject = (typeof SNIPE_OBJECTS)[number];

/** What the fetch phase reads, in order (licence seats per licence; the activity report when history is asked). */
export const FETCH_TYPES = [...SNIPE_OBJECTS, 'license_seats', 'history'] as const;
export type FetchType = (typeof FETCH_TYPES)[number];

/** Every line of the reconciliation report. */
export const REPORT_TYPES = [...SNIPE_OBJECTS, 'license_seats', 'files', 'history'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** The list endpoint of each type (seats and history are special: see the fetcher). */
export const ENDPOINT: Record<Exclude<FetchType, 'license_seats' | 'history'>, string> = {
  // the fieldsets carry their fields (`fields.rows`) and the models they apply to
  custom_fields: '/fieldsets',
  status_labels: '/statuslabels',
  suppliers: '/suppliers',
  companies: '/companies',
  categories: '/categories',
  manufacturers: '/manufacturers',
  models: '/models',
  departments: '/departments',
  locations: '/locations',
  users: '/users',
  assets: '/hardware',
  accessories: '/accessories',
  consumables: '/consumables',
  licenses: '/licenses',
  maintenances: '/maintenances',
};

/** The words of each type, for messages. */
export const LABEL: Record<ReportType, string> = {
  custom_fields: 'custom fields',
  status_labels: 'status labels',
  suppliers: 'suppliers',
  companies: 'companies',
  categories: 'categories',
  manufacturers: 'manufacturers',
  models: 'models',
  departments: 'departments',
  locations: 'locations',
  users: 'users',
  assets: 'assets',
  accessories: 'accessories',
  consumables: 'consumables',
  licenses: 'licences',
  license_seats: 'licence seats',
  maintenances: 'maintenances',
  files: 'files',
  history: 'history',
};

/** What each type needs read too (and imported first) so its references resolve. */
const DEPENDS: Partial<Record<SnipeObject, SnipeObject[]>> = {
  models: ['categories', 'manufacturers', 'custom_fields'],
  users: ['departments', 'locations'],
  assets: [
    'custom_fields',
    'status_labels',
    'suppliers',
    'categories',
    'manufacturers',
    'models',
    'locations',
    'users',
  ],
  accessories: ['categories', 'manufacturers', 'suppliers', 'locations'],
  consumables: ['categories', 'manufacturers', 'suppliers', 'locations'],
  licenses: ['categories', 'manufacturers', 'suppliers', 'users', 'assets'],
  maintenances: ['assets', 'suppliers'],
};

/** The selection with its dependencies, in dependency order. */
export function withDependencies(selected: readonly SnipeObject[]): SnipeObject[] {
  const want = new Set<SnipeObject>();
  const add = (t: SnipeObject) => {
    if (want.has(t)) return;
    want.add(t);
    for (const d of DEPENDS[t] ?? []) add(d);
  };
  for (const t of selected) add(t);
  return SNIPE_OBJECTS.filter((t) => want.has(t));
}

/** The types the fetch phase reads for a run, in order. */
export function fetchPlan(objects: readonly SnipeObject[], includeHistory: boolean): FetchType[] {
  const out: FetchType[] = [...objects];
  if (objects.includes('licenses')) out.splice(out.indexOf('licenses') + 1, 0, 'license_seats');
  if (includeHistory) out.push('history');
  return out;
}

// ------------------------------------------------------------------------------ defensive readers

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A text field (numbers become text); empty and missing are undefined. HTML entities Snipe-IT escapes are undone. */
export function text(o: unknown, ...keys: string[]): string | undefined {
  if (!isObj(o)) return undefined;
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim() !== '') return unescape(v.trim());
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

/** The `{ id, name }` reference of a field (`model`, `category`, ...): its id as text and its name. */
export function ref(o: unknown, key: string): { id: string; name: string | undefined } | undefined {
  if (!isObj(o)) return undefined;
  const v = o[key];
  if (isObj(v)) {
    const id = text(v, 'id');
    return id ? { id, name: text(v, 'name', 'username') } : undefined;
  }
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)))
    return { id: String(v), name: undefined };
  return undefined;
}

/** A number field (`qty`, `seats`, ...). */
export function num(o: unknown, ...keys: string[]): number | undefined {
  if (!isObj(o)) return undefined;
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return undefined;
}

/** A date field: `{ date, formatted }`, `{ datetime, formatted }` or a plain string; YYYY-MM-DD. */
export function day(o: unknown, key: string): string | undefined {
  const at = instant(o, key);
  return at ? at.slice(0, 10) : undefined;
}

/** An instant: `{ datetime }`, `{ date }` or a string; an ISO text (UTC when the source names no zone). */
export function instant(o: unknown, key: string): string | undefined {
  if (!isObj(o)) return undefined;
  const v = o[key];
  const raw = isObj(v)
    ? (text(v, 'datetime', 'date') ?? undefined)
    : typeof v === 'string'
      ? v
      : undefined;
  if (!raw) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/.exec(raw.trim());
  if (!m) return undefined;
  return m[2] ? `${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}Z` : m[1]!;
}

/** Snipe-IT escapes text for HTML in its API answers (`&amp;`, `&#039;`). */
function unescape(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * A cost as Snipe-IT writes it (`"1249.00"`, `"2.297,10"`, `"1,249.00"`) in minor units, or undefined. The last
 * separator followed by one or two digits is the decimal one.
 */
export function minorUnits(o: unknown, ...keys: string[]): number | undefined {
  const t = text(o, ...keys);
  if (!t) return undefined;
  const clean = t.replace(/[^\d.,-]/g, '');
  if (!/\d/.test(clean) || clean.startsWith('-')) return undefined;
  const m = /^(.*?)[.,](\d{1,2})$/.exec(clean);
  const whole = (m ? m[1]! : clean).replace(/[.,]/g, '');
  const frac = m ? m[2]!.padEnd(2, '0') : '00';
  const n = Number(whole || '0') * 100 + Number(frac);
  return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : undefined;
}

/** The cost as a plain decimal text (`"2297.10"`) for an import cell. */
export function costText(o: unknown, ...keys: string[]): string | undefined {
  const minor = minorUnits(o, ...keys);
  if (minor === undefined) return undefined;
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

// ------------------------------------------------------------------------------ estimate

export interface Estimate {
  requests: number;
  minutes: number;
  history_requests: number;
  history_minutes: number;
  files_requests: number;
  files_minutes: number;
  per_asset_history_minutes: number;
  exact: boolean;
}

const pages = (n: number, size: number) => Math.max(1, Math.ceil(n / Math.max(1, size)));
const minutes = (requests: number, rate: number) => Math.ceil(requests / Math.max(1, rate));

/**
 * How long the stages take at the connection's rate. With the counts the fetch read (`exact`) or from the asset
 * count alone (a connection test): then every other type is guessed small and the history at four events an asset.
 */
export function estimate(
  totals: Partial<Record<FetchType | 'files', number>>,
  rate: number,
  pageSize: number,
  exact: boolean,
): Estimate {
  const assets = totals.assets ?? 0;
  let requests = 0;
  for (const t of SNIPE_OBJECTS)
    requests += pages(totals[t] ?? (exact ? 0 : t === 'users' ? assets / 4 : 50), pageSize);
  // one request a licence for its seats (more for licences with more seats than a page)
  requests += totals.licenses ?? (exact ? 0 : 20);
  // the activity report, check-outs and check-ins: two passes of pages
  const events = totals.history ?? assets * 4;
  const historyRequests = 2 * pages(events / 2, pageSize);
  // one listing per asset plus one download per file (a file on one asset in five, when not known)
  const filesRequests = assets + (totals.files ?? Math.ceil(assets / 5));
  return {
    requests,
    minutes: minutes(requests, rate),
    history_requests: historyRequests,
    history_minutes: minutes(historyRequests, rate),
    files_requests: filesRequests,
    files_minutes: minutes(filesRequests, rate),
    per_asset_history_minutes: minutes(assets, rate),
    exact,
  };
}
