import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake Snipe-IT REST API for the importer's contract and e2e tests (M5-SNIPE-01, ED-71). Its answers are a
 * RECORDED FIXTURE SET written from the response shapes of Snipe-IT's public API reference (snipe-it.readme.io,
 * API 8.x): `{ total, rows }` lists paged with `limit` / `offset` (at most 500 a page, Snipe-IT's MAX_RESULTS),
 * `{ id, name }` references, `{ date, formatted }` / `{ datetime, formatted }` dates, locale-formatted costs,
 * `custom_fields: { <label>: { field, value, field_format, element } }`, `status_label.status_meta`,
 * `assigned_to: { id, name, type }`, a licence's `product_key`, 401 for a bad token and 200 `{ status: "error" }`
 * for a missing object. No Snipe-IT code was read or copied (AGPL-3.0); only its published API documentation.
 * Tokens are fake (`DEMO-SNIPE-TOKEN`).
 */

export const FAKE_TOKEN = 'DEMO-SNIPE-TOKEN';
const MAX_RESULTS = 500;

type Obj = Record<string, unknown>;

export interface Dataset {
  fieldsets: Obj[];
  statuslabels: Obj[];
  suppliers: Obj[];
  companies: Obj[];
  categories: Obj[];
  manufacturers: Obj[];
  models: Obj[];
  departments: Obj[];
  locations: Obj[];
  users: Obj[];
  hardware: Obj[];
  accessories: Obj[];
  consumables: Obj[];
  licenses: Obj[];
  /** seats by licence id */
  seats: Map<number, Obj[]>;
  maintenances: Obj[];
  activity: Obj[];
  /** files by asset id */
  files: Map<number, Obj[]>;
}

const d = (date: string) => ({ date, formatted: date });
const dt = (datetime: string) => ({ datetime, formatted: datetime });
const r = (id: number, name: string) => ({ id, name });

/** PDF bytes good enough for content sniffing. */
export const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');

/**
 * A deterministic dataset: `assets` assets (the last two are ChromeOS devices loaded by google2snipe, with their
 * Google values in custom fields), users, nested locations, licences with seats (held by users and assets), and a
 * few of every other object. `suffix` makes names unique per test.
 */
export function seedDataset(opts: {
  assets: number;
  users?: number;
  suffix?: string;
  files?: boolean;
}): Dataset {
  const sfx = opts.suffix ?? '';
  const nUsers = opts.users ?? Math.max(5, Math.ceil(opts.assets / 5));
  const fieldsets = [
    {
      id: 1,
      name: 'Laptops',
      fields: {
        total: 3,
        rows: [
          {
            id: 1,
            name: 'MAC Address',
            db_column_name: '_snipeit_mac_address_1',
            format: 'MAC',
            field_values: null,
            field_values_array: null,
            type: 'text',
            required: 0,
          },
          {
            id: 2,
            name: 'RAM (GB)',
            db_column_name: '_snipeit_ram_gb_2',
            format: 'NUMERIC',
            field_values: null,
            field_values_array: null,
            type: 'text',
            required: 0,
          },
          {
            id: 3,
            name: 'Encrypted note',
            db_column_name: '_snipeit_encrypted_note_3',
            format: 'ANY',
            field_values: null,
            field_values_array: null,
            type: 'text',
            required: 0,
            field_encrypted: 1,
          },
        ],
      },
      models: { total: 1, rows: [r(1, `Latitude 5440${sfx}`)] },
    },
    {
      id: 2,
      name: 'Chromebooks (google2snipe)',
      fields: {
        total: 3,
        rows: [
          {
            id: 4,
            name: 'Org Unit Path',
            db_column_name: '_snipeit_org_unit_path_4',
            format: 'ANY',
            type: 'text',
            required: 0,
          },
          {
            id: 5,
            name: 'OS Version',
            db_column_name: '_snipeit_os_version_5',
            format: 'ANY',
            type: 'text',
            required: 0,
          },
          {
            id: 6,
            name: 'Auto Update Expiration',
            db_column_name: '_snipeit_auto_update_expiration_6',
            format: 'DATE',
            type: 'text',
            required: 0,
          },
        ],
      },
      models: { total: 1, rows: [r(3, `Chromebook 314${sfx}`)] },
    },
  ];
  const statuslabels = [
    {
      id: 1,
      name: 'Ready to Deploy',
      type: 'deployable',
      color: '#2e7d32',
      status_meta: 'deployable',
    },
    { id: 2, name: `Awaiting imaging${sfx}`, type: 'pending', color: '#ffaa00' },
    { id: 3, name: `Broken beyond repair${sfx}`, type: 'undeployable', color: '#cc0000' },
    { id: 4, name: 'Archived', type: 'archived', color: null },
  ];
  const suppliers = [
    {
      id: 1,
      name: `CDW${sfx}`,
      email: 'sales@cdw.example',
      phone: '555-0100',
      url: 'https://cdw.example',
      address: '1 Main St',
      city: 'Chicago',
      contact: 'Pat',
    },
    { id: 2, name: `Insight${sfx}`, email: 'not-an-email', url: 'ftp://bad' },
  ];
  const companies = [{ id: 1, name: `Acme Holdings${sfx}` }];
  const categories = [
    { id: 1, name: `Laptops${sfx}`, category_type: 'asset' },
    { id: 2, name: `Chromebooks${sfx}`, category_type: 'asset' },
    { id: 3, name: `Keyboards${sfx}`, category_type: 'accessory' },
    { id: 4, name: `Toner${sfx}`, category_type: 'consumable' },
    { id: 5, name: `Office software${sfx}`, category_type: 'license' },
  ];
  const manufacturers = [
    {
      id: 1,
      name: `Dell${sfx}`,
      url: 'https://dell.example',
      support_email: 'support@dell.example',
    },
    { id: 2, name: `Acer${sfx}` },
    { id: 3, name: `Microsoft${sfx}` },
  ];
  const models = [
    {
      id: 1,
      name: `Latitude 5440${sfx}`,
      model_number: 'L5440',
      manufacturer: r(1, `Dell${sfx}`),
      category: r(1, `Laptops${sfx}`),
      fieldset: r(1, 'Laptops'),
    },
    {
      id: 2,
      name: `Latitude 5440${sfx}`,
      model_number: 'L5440-B',
      manufacturer: r(1, `Dell${sfx}`),
      category: r(1, `Laptops${sfx}`),
      fieldset: r(1, 'Laptops'),
    },
    {
      id: 3,
      name: `Chromebook 314${sfx}`,
      model_number: 'CB314',
      manufacturer: r(2, `Acer${sfx}`),
      category: r(2, `Chromebooks${sfx}`),
      fieldset: r(2, 'Chromebooks (google2snipe)'),
    },
  ];
  const departments = [r(1, `Finance${sfx}`), r(2, `IT${sfx}`)];
  const locations = [
    {
      id: 1,
      name: `HQ${sfx}`,
      parent: null,
      address: '1 Main St',
      city: 'Oslo',
      country: 'NO',
      zip: '0150',
    },
    { id: 2, name: 'Floor 2', parent: r(1, `HQ${sfx}`) },
    { id: 3, name: 'Room 2/14', parent: r(2, 'Floor 2') },
    { id: 4, name: `Warehouse${sfx}`, parent: null, country: 'Norway' },
  ];
  const users: Obj[] = [];
  for (let i = 1; i <= nUsers; i++) {
    users.push({
      id: i,
      name: `User ${i}${sfx}`,
      first_name: 'User',
      last_name: `${i}${sfx}`,
      username: `user${i}${sfx}`.toLowerCase().replace(/[^a-z0-9]/g, ''),
      // every 7th user has no email (matched by user name), one has a broken address
      email:
        i % 7 === 0
          ? null
          : i === 3
            ? 'broken@'
            : `user${i}${sfx}@example.com`.toLowerCase().replace(/[^a-z0-9@.]/g, ''),
      employee_num: i % 2 === 0 ? `E${i}${sfx}`.replace(/[^A-Za-z0-9]/g, '') : '',
      jobtitle: 'Staff',
      phone: '555-0101',
      department: r(1 + (i % 2), i % 2 ? `IT${sfx}` : `Finance${sfx}`),
      location: r(1, `HQ${sfx}`),
      activated: true,
      notes: '',
    });
  }
  const hardware: Obj[] = [];
  for (let i = 1; i <= opts.assets; i++) {
    const chrome = i > opts.assets - 2;
    const model = chrome ? models[2]! : models[i % 2]!;
    const assigned =
      i % 3 === 0
        ? { id: 1 + (i % nUsers), name: `User ${1 + (i % nUsers)}`, type: 'user' }
        : i % 10 === 1
          ? { id: 3, name: 'Room 2/14', type: 'location' }
          : i === 5
            ? { id: 1, name: 'Asset 1', type: 'asset' }
            : null;
    hardware.push({
      id: i,
      name: chrome ? `CB-${i}` : `Laptop ${i}`,
      asset_tag: `SN${sfx}-${String(i).padStart(5, '0')}`.replace(/[^A-Za-z0-9-]/g, ''),
      serial: chrome
        ? `5CD${sfx}${i}`.replace(/[^A-Za-z0-9]/g, '')
        : `SER${sfx}${i}`.replace(/[^A-Za-z0-9]/g, ''),
      model: r(model.id as number, model.name as string),
      model_number: model.model_number,
      status_label:
        i % 11 === 0
          ? { id: 2, name: 'Awaiting imaging', status_type: 'pending', status_meta: 'pending' }
          : {
              id: 1,
              name: 'Ready to Deploy',
              status_type: 'deployable',
              status_meta: assigned ? 'deployed' : 'deployable',
            },
      category: model.category,
      manufacturer: model.manufacturer,
      supplier: i % 4 === 0 ? r(1, `CDW${sfx}`) : null,
      notes: i === 2 ? 'Fish &amp; chips' : null,
      order_number: i % 5 === 0 ? `PO-${i}` : null,
      company: r(1, `Acme Holdings${sfx}`),
      location:
        assigned?.type === 'location'
          ? r(3, 'Room 2/14')
          : r(i % 2 ? 4 : 2, i % 2 ? `Warehouse${sfx}` : 'Floor 2'),
      rtd_location: r(4, `Warehouse${sfx}`),
      assigned_to: assigned,
      warranty_months: i % 6 === 0 ? 36 : null,
      warranty_expires: null,
      purchase_date: i % 6 === 0 ? d('2023-02-27') : null,
      purchase_cost: i % 6 === 0 ? '2.297,10' : i % 4 === 0 ? '1249.00' : null,
      created_at: dt('2023-01-01 10:00:00'),
      updated_at: dt('2023-06-01 10:00:00'),
      deleted_at: null,
      custom_fields: chrome
        ? {
            'Org Unit Path': {
              field: '_snipeit_org_unit_path_4',
              value: '/Students/Grade 5',
              field_format: 'ANY',
              element: 'text',
            },
            'OS Version': {
              field: '_snipeit_os_version_5',
              value: '120.0.6099.235',
              field_format: 'ANY',
              element: 'text',
            },
            'Auto Update Expiration': {
              field: '_snipeit_auto_update_expiration_6',
              value: '2030-06-01',
              field_format: 'DATE',
              element: 'text',
            },
          }
        : {
            'MAC Address': {
              field: '_snipeit_mac_address_1',
              value: `00:11:22:33:44:${(i % 256).toString(16).padStart(2, '0')}`,
              field_format: 'MAC',
              element: 'text',
            },
            'RAM (GB)': {
              field: '_snipeit_ram_gb_2',
              value: i === 4 ? 'sixteen' : '16',
              field_format: 'NUMERIC',
              element: 'text',
            },
          },
      available_actions: { checkout: true, checkin: true },
      image: null,
    });
  }
  const accessories = [
    {
      id: 1,
      name: `USB keyboard${sfx}`,
      category: r(3, `Keyboards${sfx}`),
      manufacturer: r(1, `Dell${sfx}`),
      supplier: r(1, `CDW${sfx}`),
      qty: 20,
      min_qty: 2,
      remaining_qty: 15,
      purchase_cost: '19.99',
      purchase_date: d('2024-01-10'),
      location: r(1, `HQ${sfx}`),
    },
  ];
  const consumables = [
    {
      id: 1,
      name: `HP 26A toner${sfx}`,
      category: r(4, `Toner${sfx}`),
      qty: 10,
      remaining: 7,
      min_amt: 1,
      purchase_cost: '89.50',
      item_no: 'CF226A',
    },
  ];
  const licenses = [
    {
      id: 1,
      name: `Office 365${sfx}`,
      product_key: 'DEMO-KEY-AAAA-BBBB',
      seats: 10,
      free_seats_count: 7,
      manufacturer: r(3, `Microsoft${sfx}`),
      category: r(5, `Office software${sfx}`),
      supplier: r(1, `CDW${sfx}`),
      purchase_date: d('2024-01-01'),
      purchase_cost: '1.200,00',
      expiration_date: '2027-01-01',
      license_name: 'IT',
      notes: '',
    },
    {
      id: 2,
      name: `Visio${sfx}`,
      product_key: null,
      seats: 2,
      free_seats_count: 1,
      manufacturer: r(3, `Microsoft${sfx}`),
    },
    { id: 3, name: `Visio${sfx}`, product_key: 'DEMO-KEY-VISIO-2', seats: 1, free_seats_count: 1 },
  ];
  const seats = new Map<number, Obj[]>();
  seats.set(1, [
    { id: 11, license_id: 1, assigned_user: r(1, 'User 1'), assigned_asset: null },
    { id: 12, license_id: 1, assigned_user: r(2, 'User 2'), assigned_asset: null },
    { id: 13, license_id: 1, assigned_user: null, assigned_asset: r(2, 'Laptop 2') },
    ...Array.from({ length: 7 }, (_, k) => ({
      id: 14 + k,
      license_id: 1,
      assigned_user: null,
      assigned_asset: null,
    })),
  ]);
  seats.set(2, [
    { id: 21, license_id: 2, assigned_user: r(4, 'User 4'), assigned_asset: null },
    { id: 22, license_id: 2, assigned_user: null, assigned_asset: null },
  ]);
  seats.set(3, [{ id: 31, license_id: 3, assigned_user: null, assigned_asset: null }]);
  const maintenances = [
    {
      id: 1,
      asset: { id: 1, name: 'Laptop 1', asset_tag: 'x' },
      title: 'Battery swap',
      asset_maintenance_type: 'Repair',
      start_date: dt('2024-02-01 09:00:00'),
      completion_date: dt('2024-02-03 17:00:00'),
      cost: '120.00',
      supplier: r(1, `CDW${sfx}`),
      notes: 'ok',
    },
    {
      id: 2,
      asset: { id: 2, name: 'Laptop 2', asset_tag: 'y' },
      title: 'Yearly check',
      maintenance_type_details: { id: 3, name: 'Maintenance' },
      start_date: dt('2024-05-01 09:00:00'),
      completion_date: null,
      cost: null,
    },
    {
      id: 3,
      asset: { id: 99999, name: 'Gone', asset_tag: 'z' },
      title: 'Orphan',
      asset_maintenance_type: 'Repair',
      start_date: dt('2024-05-01 09:00:00'),
    },
  ];
  const activity: Obj[] = [];
  let logId = 1;
  for (let i = 3; i <= opts.assets; i += 3) {
    activity.push({
      id: logId++,
      created_at: dt('2023-03-01 08:00:00'),
      action_type: 'checkout',
      item: { id: i, name: `Laptop ${i}`, type: 'asset' },
      target: { id: 1, name: 'User 1', type: 'user' },
      note: 'issued',
      admin: r(1, 'Admin'),
    });
    activity.push({
      id: logId++,
      created_at: dt('2023-04-01 08:00:00'),
      action_type: 'checkin from',
      item: { id: i, name: `Laptop ${i}`, type: 'asset' },
      target: { id: 1, name: 'User 1', type: 'user' },
      note: null,
      admin: r(1, 'Admin'),
    });
  }
  const files = new Map<number, Obj[]>();
  if (opts.files !== false) {
    files.set(1, [
      {
        id: 1,
        filename: 'invoice.pdf',
        url: '/hardware/1/files/1',
        created_at: dt('2023-01-01 10:00:00'),
      },
      { id: 2, filename: 'script.exe', url: '/hardware/1/files/2' },
    ]);
    files.set(2, [{ id: 3, filename: 'warranty.pdf' }]);
  }
  return {
    fieldsets,
    statuslabels,
    suppliers,
    companies,
    categories,
    manufacturers,
    models,
    departments,
    locations,
    users,
    hardware,
    accessories,
    consumables,
    licenses,
    seats,
    maintenances,
    activity,
    files,
  };
}

export interface FakeSnipeIt {
  url: string;
  port: number;
  dataset: Dataset;
  /** Every request path (with query) served. */
  log: string[];
  /** Answer 429 (Retry-After: 1) to every n-th request; 0 = never. */
  throttleEvery: number;
  /** Paths (prefix, without /api/v1) that answer 500 while listed. */
  failing: Set<string>;
  /**
   * A hostile source (security review 2026-12-16): this list path answers three times the rows asked for, always new
   * ids, each padded with `pad` characters, and claims a total of a billion. `null` = off.
   */
  flood: { path: string; pad: number } | null;
  /** A source that ignores the offset: this list path answers the same full page (ids 1..limit) and a billion total. */
  stuck: string | null;
  close(): Promise<void>;
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? 'text/html' : 'application/json',
    ...headers,
  });
  res.end(text);
}

function page(res: ServerResponse, rows: Obj[], q: URLSearchParams): void {
  const limit = Math.min(MAX_RESULTS, Math.max(1, Number(q.get('limit') ?? 50)));
  const offset = Math.max(0, Number(q.get('offset') ?? 0));
  send(res, 200, { total: rows.length, rows: rows.slice(offset, offset + limit) });
}

export async function startFakeSnipeIt(dataset: Dataset, token = FAKE_TOKEN): Promise<FakeSnipeIt> {
  const state: Omit<FakeSnipeIt, 'url' | 'port' | 'close'> = {
    dataset,
    log: [],
    throttleEvery: 0,
    failing: new Set(),
    flood: null,
    stuck: null,
  };
  let count = 0;
  let floodId = 1_000_000;
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://fake');
    state.log.push(`${url.pathname}${url.search}`);
    count++;
    if (url.pathname.startsWith('/notsnipe')) return send(res, 200, '<html>login</html>');
    if (!url.pathname.startsWith('/api/v1/')) return send(res, 404, '<html>not found</html>');
    if (req.headers.authorization !== `Bearer ${token}`)
      return send(res, 401, {
        status: 'error',
        messages: 'An Error has occured! Unauthenticated.',
        payload: null,
      });
    if (state.throttleEvery > 0 && count % state.throttleEvery === 0)
      return send(res, 429, { message: 'Too Many Attempts.' }, { 'retry-after': '1' });
    const path = url.pathname.slice('/api/v1'.length);
    for (const p of state.failing)
      if (path.startsWith(p)) return send(res, 500, { message: 'Server Error' });
    const q = url.searchParams;
    const ds = state.dataset;
    const asked = Math.min(MAX_RESULTS, Math.max(1, Number(q.get('limit') ?? 50)));
    if (state.flood && path === state.flood.path) {
      const pad = 'y'.repeat(state.flood.pad);
      const rows = Array.from({ length: asked * 3 }, () => {
        const id = floodId++;
        return { id, name: `Flood ${id}`, username: `flood${id}`, pad };
      });
      return send(res, 200, { total: 1_000_000_000, rows });
    }
    if (state.stuck && path === state.stuck) {
      const rows = Array.from({ length: asked }, (_, i) => ({ id: i + 1, name: `Stuck ${i + 1}` }));
      return send(res, 200, { total: 1_000_000_000, rows });
    }
    const lists: Record<string, Obj[]> = {
      '/fieldsets': ds.fieldsets,
      '/statuslabels': ds.statuslabels,
      '/suppliers': ds.suppliers,
      '/companies': ds.companies,
      '/categories': ds.categories,
      '/manufacturers': ds.manufacturers,
      '/models': ds.models,
      '/departments': ds.departments,
      '/locations': ds.locations,
      '/users': ds.users,
      '/hardware': ds.hardware,
      '/accessories': ds.accessories,
      '/consumables': ds.consumables,
      '/licenses': ds.licenses,
      '/maintenances': ds.maintenances,
    };
    if (lists[path]) return page(res, lists[path], q);
    let m = /^\/licenses\/(\d+)\/seats$/.exec(path);
    if (m) {
      const seats = ds.seats.get(Number(m[1]));
      if (!seats)
        return send(res, 200, {
          status: 'error',
          messages: 'License does not exist.',
          payload: null,
        });
      return page(res, seats, q);
    }
    if (path === '/reports/activity') {
      const action = q.get('action_type');
      return page(
        res,
        ds.activity.filter((a) => !action || a.action_type === action),
        q,
      );
    }
    m = /^\/hardware\/(\d+)\/files$/.exec(path);
    if (m) return page(res, ds.files.get(Number(m[1])) ?? [], q);
    m = /^\/hardware\/(\d+)\/files\/(\d+)$/.exec(path);
    if (m) {
      const f = (ds.files.get(Number(m[1])) ?? []).find((x) => x.id === Number(m![2]));
      if (!f) return send(res, 200, { status: 'error', messages: 'File does not exist.' });
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(String(f.filename).endsWith('.pdf') ? PDF_BYTES : Buffer.from('MZ binary'));
      return;
    }
    return send(res, 200, { status: 'error', messages: 'Method not allowed', payload: null });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const fake = Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }) as FakeSnipeIt;
  return fake;
}
