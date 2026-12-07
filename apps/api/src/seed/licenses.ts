import { randomInt } from 'node:crypto';
import { uuidv7 } from '../ids/uuidv7.js';
import { keyContext } from '../licenses/index.js';
import type { SecretBox } from '../ports/index.js';
import { asBytes, type Tx } from '../tenancy/index.js';

/** Who holds the seats of a demo licence. */
interface DemoHolders {
  /** demo people by employee reference (`E-1000` ... employees, `S-2006` ... students), in order */
  people?: string[];
  /** demo computers: `windows` = the Windows 11 laptops and the desktops, `computers` = every laptop and desktop */
  assets?: { kind: 'windows' | 'computers'; count: number };
}

/** A seat that was held and freed again (the seat history of the licence shows it). */
interface DemoFreedSeat {
  person: string;
  assignedDaysAgo: number;
  freedDaysAgo: number;
  note: string;
}

export interface DemoLicenseSeed {
  name: string;
  publisher: string;
  vendor: string | null;
  category: string;
  seats: number;
  /**
   * Seats after a renewal with fewer seats: the licence is created with `seats`, its seats are assigned, then
   * `seats` is lowered (as `PATCH /v1/licenses/{id}` allows), which leaves the licence over-assigned.
   */
  renewedSeats?: number;
  /** days from today; null = perpetual */
  expiresInDays: number | null;
  purchasedDaysAgo: number;
  /** total cost in US cents (converted to the organisation's currency) */
  costUsdMinor: number;
  /** a fake key is generated (`DEMO-XXXXX-...`) and envelope-encrypted like the API does */
  key: boolean;
  /** how long ago the current seats were handed out (default: a day after the purchase) */
  assignedDaysAgo?: number;
  notes?: string;
  holders: DemoHolders;
  freed?: DemoFreedSeat[];
}

/**
 * The demo software licences (M5-LIC, ED-66), the same in every demo organisation. Together they exercise every
 * screen and filter of the licences page: Adobe Creative Cloud expires in 20 days ("Expiring soon", the 30-day
 * alert), Zoom expired 10 days ago, AutoCAD LT has every seat in use, Visual Studio is over-assigned (renewed with
 * 4 seats while 6 are in use), Windows 11 Pro and Office LTSC are perpetual and held by devices, Canva costs
 * nothing. Microsoft 365, Adobe and AutoCAD have freed seats in their history.
 */
export const DEMO_LICENSES: DemoLicenseSeed[] = [
  {
    name: 'Microsoft 365 Business Standard',
    publisher: 'Microsoft',
    vendor: 'Insight',
    category: 'Productivity',
    seats: 50,
    expiresInDays: 150,
    purchasedDaysAgo: 215,
    costUsdMinor: 750_000,
    key: false,
    notes:
      'Annual subscription, billed through Insight. Seats are added in the Microsoft 365 admin centre.',
    holders: { people: ['E-1000', 'E-1001', 'E-1002', 'E-1003', 'E-1004', 'E-1005'] },
    freed: [
      {
        person: 'S-2007',
        assignedDaysAgo: 200,
        freedDaysAgo: 90,
        note: 'Student account moved to Google Workspace.',
      },
    ],
  },
  {
    name: 'Google Workspace for Education Plus',
    publisher: 'Google',
    vendor: 'CDW',
    category: 'Productivity',
    seats: 100,
    expiresInDays: 240,
    purchasedDaysAgo: 125,
    costUsdMinor: 50_000,
    key: false,
    holders: { people: ['S-2006', 'S-2007', 'S-2008', 'S-2009', 'S-2010', 'S-2011', 'E-1002'] },
  },
  {
    name: 'Adobe Creative Cloud All Apps',
    publisher: 'Adobe',
    vendor: 'CDW',
    category: 'Creative',
    seats: 10,
    expiresInDays: 20,
    purchasedDaysAgo: 345,
    costUsdMinor: 1_079_880,
    key: true,
    notes: 'VIP agreement. Renewal quote requested from CDW: decide before the expiry date.',
    holders: { people: ['E-1004', 'E-1002', 'E-1003', 'S-2010'] },
    freed: [
      {
        person: 'E-1001',
        assignedDaysAgo: 200,
        freedDaysAgo: 40,
        note: 'Moved to Canva for Education.',
      },
    ],
  },
  {
    name: 'Windows 11 Pro (volume licence)',
    publisher: 'Microsoft',
    vendor: 'Insight',
    category: 'Operating systems',
    seats: 60,
    expiresInDays: null,
    purchasedDaysAgo: 700,
    costUsdMinor: 1_194_000,
    key: true,
    notes: 'Multiple activation key: one activation per device.',
    holders: { assets: { kind: 'windows', count: 40 } },
  },
  {
    name: 'Microsoft Office LTSC Standard 2021',
    publisher: 'Microsoft',
    vendor: 'Insight',
    category: 'Productivity',
    seats: 25,
    expiresInDays: null,
    purchasedDaysAgo: 600,
    costUsdMinor: 872_500,
    key: true,
    holders: { assets: { kind: 'windows', count: 15 } },
  },
  {
    name: 'Zoom Workplace Pro',
    publisher: 'Zoom',
    vendor: 'CDW',
    category: 'Productivity',
    seats: 15,
    expiresInDays: -10,
    purchasedDaysAgo: 375,
    costUsdMinor: 224_850,
    key: false,
    notes:
      'Not renewed: meetings moved to Microsoft Teams. Free the seats and archive the licence.',
    holders: { people: ['E-1000', 'E-1002', 'E-1004', 'E-1005', 'E-1003'] },
  },
  {
    name: 'ESET PROTECT Entry',
    publisher: 'ESET',
    vendor: 'CDW',
    category: 'Security',
    seats: 120,
    expiresInDays: 60,
    purchasedDaysAgo: 305,
    costUsdMinor: 456_000,
    key: true,
    holders: { assets: { kind: 'computers', count: 90 } },
  },
  {
    name: 'AutoCAD LT',
    publisher: 'Autodesk',
    vendor: 'Insight',
    category: 'Creative',
    seats: 3,
    expiresInDays: 200,
    purchasedDaysAgo: 165,
    costUsdMinor: 163_500,
    key: true,
    holders: { people: ['E-1003', 'S-2008', 'S-2009'] },
    freed: [
      {
        person: 'E-1001',
        assignedDaysAgo: 160,
        freedDaysAgo: 70,
        note: 'Left the design project.',
      },
    ],
  },
  {
    name: 'Minecraft Education',
    publisher: 'Microsoft',
    vendor: 'Insight',
    category: 'Education',
    seats: 30,
    expiresInDays: 300,
    purchasedDaysAgo: 65,
    costUsdMinor: 15_120,
    key: false,
    holders: { people: ['S-2006', 'S-2007', 'S-2008', 'S-2009', 'S-2010', 'S-2011'] },
  },
  {
    name: 'Canva for Education',
    publisher: 'Canva',
    vendor: null,
    category: 'Creative',
    seats: 100,
    expiresInDays: null,
    purchasedDaysAgo: 150,
    costUsdMinor: 0,
    key: false,
    notes: 'Free for schools; verified with the school email domain.',
    holders: { people: ['E-1004', 'E-1001', 'S-2010', 'S-2011'] },
  },
  {
    name: 'JetBrains All Products Pack',
    publisher: 'JetBrains',
    vendor: 'CDW',
    category: 'Development',
    seats: 5,
    expiresInDays: 100,
    purchasedDaysAgo: 265,
    costUsdMinor: 389_500,
    key: true,
    holders: { people: ['E-1000', 'E-1001', 'E-1005'] },
  },
  {
    name: 'Visual Studio Professional 2022',
    publisher: 'Microsoft',
    vendor: 'Insight',
    category: 'Development',
    seats: 6,
    renewedSeats: 4,
    expiresInDays: 330,
    purchasedDaysAgo: 35,
    assignedDaysAgo: 300,
    costUsdMinor: 199_600,
    key: true,
    notes: 'Renewed with 4 seats instead of 6: free two seats.',
    holders: { people: ['E-1000', 'E-1001', 'E-1005', 'E-1002', 'E-1004', 'E-1003'] },
  },
  {
    name: 'Slack Business+',
    publisher: 'Slack',
    vendor: 'CDW',
    category: 'Productivity',
    seats: 20,
    expiresInDays: 45,
    purchasedDaysAgo: 320,
    costUsdMinor: 360_000,
    key: false,
    holders: { people: ['E-1000', 'E-1001', 'E-1002', 'E-1003', 'E-1004', 'E-1005'] },
  },
];

/** The licence categories of the demo (kind `license`). */
const DEMO_LICENSE_CATEGORIES: Record<string, string> = {
  Productivity: 'Office, mail and meetings.',
  Creative: 'Design, drawing and media.',
  Security: 'Endpoint protection.',
  'Operating systems': 'Operating system licences.',
  Education: 'Teaching and learning software.',
  Development: 'Programming tools.',
};

/** Rough rates for the demo costs (US cents -> the organisation's minor units). */
const USD_RATES: Record<string, number> = { USD: 1, INR: 83, EUR: 0.92, GBP: 0.79, NOK: 10.7 };

/** Days to the warranty end of the two demo Chromebooks given a warranty (the 30-day warranty alert). */
export const DEMO_WARRANTY_DAYS = [12, 25];

const KEY_ALPHABET = 'BCDFGHJKMNPQRTVWXY2346789';

/** A fake key that cannot be mistaken for a real one: `DEMO-XXXXX-XXXXX-XXXXX-XXXXX`. */
export function demoLicenseKey(): string {
  const group = () =>
    Array.from({ length: 5 }, () => KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]).join('');
  return ['DEMO', group(), group(), group(), group()].join('-');
}

/**
 * The demo licences of one organisation: every {@link DEMO_LICENSES} entry the organisation does not have yet
 * (matched by name, case-insensitively, archived licences included) is created with its publisher, vendor,
 * category, key and seats. Idempotent: a licence that exists is never touched again, so a re-run adds only what
 * is missing and keeps the founder's edits; a stack seeded before licences existed gets them on its next start.
 *
 * Keys are encrypted with the SecretBox under the same context as the API (`keyContext`): never stored in clear.
 * Without a SecretBox (tests that do not pass one) the licences are created without keys.
 */
export async function ensureDemoLicenses(
  trx: Tx,
  tenantId: string,
  orgName: string,
  secretBox: SecretBox | undefined,
  now: Date = new Date(),
): Promise<{ licenses: number; seats: number }> {
  const existing = new Set(
    (await trx.license.findMany({ select: { name: true } })).map((l) => l.name.toLowerCase()),
  );
  const missing = DEMO_LICENSES.filter((l) => !existing.has(l.name.toLowerCase()));
  if (missing.length === 0) return { licenses: 0, seats: 0 };
  const company = await trx.company.findFirst({
    where: { is_default: true },
    select: { id: true },
  });
  if (!company) return { licenses: 0, seats: 0 }; // not a provisioned demo tenant

  const tenant = await trx.tenant.findUnique({
    where: { id: tenantId },
    select: { base_currency: true },
  });
  const currency = tenant?.base_currency ?? 'USD';
  const rate = USD_RATES[currency] ?? 1;
  const actor = await trx.user_account.findFirst({
    where: { role_assignment: { some: { role: { key: 'tenant_admin' } } } },
    select: { id: true },
  });
  const actorId = actor?.id ?? null;

  const day = 86_400_000;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayOf = (offset: number): Date => new Date(today + offset * day);
  // a time of day in the past, so a seat handed out "today" is never in the future
  const momentOf = (daysAgo: number, hour = 9): Date =>
    new Date(Math.min(today - daysAgo * day + hour * 3_600_000, now.getTime() - 60_000));

  const people = await trx.person.findMany({
    where: { archived_at: null, status: 'active', employee_ref: { not: null } },
    select: { id: true, employee_ref: true },
  });
  const personByRef = new Map(people.map((p) => [p.employee_ref!, p.id]));
  const computers = await trx.asset.findMany({
    where: {
      archived_at: null,
      category: { name: { in: ['Laptops', 'Desktops'] }, kind: 'asset' },
    },
    select: { id: true, custom_data: true, category: { select: { name: true } } },
    orderBy: [{ asset_tag: 'asc' }],
  });
  const windows = computers.filter(
    (a) =>
      a.category.name === 'Desktops' ||
      (a.custom_data as Record<string, unknown> | null)?.os === 'Windows 11',
  );

  const lookup = async <T extends { id: string }>(
    find: () => Promise<T | null>,
    create: () => Promise<T>,
  ): Promise<string> => ((await find()) ?? (await create())).id;
  const publisherIds = new Map<string, string>();
  const vendorIds = new Map<string, string | null>();
  const categoryIds = new Map<string, string>();

  let seats = 0;
  for (const spec of missing) {
    let publisherId = publisherIds.get(spec.publisher);
    if (!publisherId) {
      publisherId = await lookup(
        () =>
          trx.manufacturer.findFirst({
            where: { name: { equals: spec.publisher, mode: 'insensitive' }, archived_at: null },
            select: { id: true },
          }),
        () =>
          trx.manufacturer.create({
            data: {
              id: uuidv7(),
              tenant_id: tenantId,
              name: spec.publisher,
              url: `https://www.${spec.publisher.toLowerCase()}.example`,
            },
            select: { id: true },
          }),
      );
      publisherIds.set(spec.publisher, publisherId);
    }
    let vendorId: string | null = null;
    if (spec.vendor) {
      if (!vendorIds.has(spec.vendor)) {
        const vendor = await trx.vendor.findFirst({
          where: { name: { equals: spec.vendor, mode: 'insensitive' }, archived_at: null },
          select: { id: true },
        });
        vendorIds.set(spec.vendor, vendor?.id ?? null); // a vendor the founder archived is left out
      }
      vendorId = vendorIds.get(spec.vendor) ?? null;
    }
    let categoryId = categoryIds.get(spec.category);
    if (!categoryId) {
      categoryId = await lookup(
        () =>
          trx.category.findFirst({
            where: {
              name: { equals: spec.category, mode: 'insensitive' },
              kind: 'license',
              archived_at: null,
            },
            select: { id: true },
          }),
        () =>
          trx.category.create({
            data: {
              id: uuidv7(),
              tenant_id: tenantId,
              name: spec.category,
              kind: 'license',
              description: DEMO_LICENSE_CATEGORIES[spec.category] ?? null,
            },
            select: { id: true },
          }),
      );
      categoryIds.set(spec.category, categoryId);
    }

    const id = uuidv7();
    const purchased = dayOf(-spec.purchasedDaysAgo);
    await trx.license.create({
      data: {
        id,
        tenant_id: tenantId,
        company_id: company.id,
        name: spec.name,
        seats: spec.seats,
        category_id: categoryId,
        manufacturer_id: publisherId,
        vendor_id: vendorId,
        order_number: `PO-${purchased.getUTCFullYear()}-L${String(DEMO_LICENSES.indexOf(spec) + 1).padStart(3, '0')}`,
        purchase_date: purchased,
        purchase_cost_minor: BigInt(Math.round(spec.costUsdMinor * rate)),
        currency,
        expiration_date: spec.expiresInDays === null ? null : dayOf(spec.expiresInDays),
        licensed_to: orgName,
        notes: spec.notes ?? null,
        key_secret:
          spec.key && secretBox
            ? asBytes(
                await secretBox.encrypt(
                  Buffer.from(demoLicenseKey(), 'utf8'),
                  keyContext(tenantId, id),
                ),
              )
            : null,
        created_by: actorId,
      },
    });

    // the seat history first: seats held and freed again
    for (const freed of spec.freed ?? []) {
      const personId = personByRef.get(freed.person);
      if (!personId) continue;
      const seatId = uuidv7();
      await trx.license_seat.create({
        data: {
          id: seatId,
          tenant_id: tenantId,
          license_id: id,
          person_id: personId,
          assigned_at: momentOf(freed.assignedDaysAgo),
          assigned_by: actorId,
          created_by: actorId,
        },
      });
      await trx.license_seat.update({
        where: { id: seatId },
        data: {
          unassigned_at: momentOf(freed.freedDaysAgo, 14),
          unassigned_by: actorId,
          unassign_note: freed.note,
          updated_by: actorId,
        },
      });
    }

    // the seats in use, never beyond the licence's seats (the database refuses that too)
    const holders: Array<{ person_id: string } | { asset_id: string }> = [
      ...(spec.holders.people ?? [])
        .map((ref) => personByRef.get(ref))
        .filter((p): p is string => p !== undefined)
        .map((p) => ({ person_id: p })),
      ...(spec.holders.assets
        ? (spec.holders.assets.kind === 'windows' ? windows : computers)
            .slice(0, spec.holders.assets.count)
            .map((a) => ({ asset_id: a.id }))
        : []),
    ].slice(0, spec.seats);
    const assignedDaysAgo = spec.assignedDaysAgo ?? Math.max(spec.purchasedDaysAgo - 1, 0);
    for (const [i, holder] of holders.entries()) {
      await trx.license_seat.create({
        data: {
          id: uuidv7(),
          tenant_id: tenantId,
          license_id: id,
          ...holder,
          assigned_at: momentOf(Math.max(assignedDaysAgo - (i % 7), 0)),
          assigned_by: actorId,
          created_by: actorId,
        },
      });
    }
    seats += holders.length;

    // a renewal with fewer seats (allowed by the API: the licence is then over-assigned)
    if (spec.renewedSeats !== undefined) {
      await trx.license.update({
        where: { id },
        data: { seats: spec.renewedSeats, updated_by: actorId },
      });
    }
  }

  // First time only (no demo licence existed yet): two loaner Chromebooks without a warranty date get one ending
  // within 30 days, so the warranty alert has something. Existing warranty dates are never changed.
  if (missing.length === DEMO_LICENSES.length) {
    const onLoan = (
      await trx.assignment.findMany({
        where: { checked_in_at: null, asset_id: { not: null } },
        select: { asset_id: true },
      })
    ).map((a) => a.asset_id!);
    const chromebooks = await trx.asset.findMany({
      where: {
        archived_at: null,
        warranty_end: null,
        category: { name: 'Chromebooks' },
        id: { notIn: onLoan },
      },
      select: { id: true },
      orderBy: [{ asset_tag: 'desc' }],
      take: DEMO_WARRANTY_DAYS.length,
    });
    for (const [i, asset] of chromebooks.entries()) {
      await trx.asset.update({
        where: { id: asset.id },
        data: { warranty_end: dayOf(DEMO_WARRANTY_DAYS[i]!) },
      });
    }
  }
  return { licenses: missing.length, seats };
}
