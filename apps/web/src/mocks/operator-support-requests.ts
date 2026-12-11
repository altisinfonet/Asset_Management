import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { problem } from './http';
import { MOCK_ORGANISATIONS, operatorState } from './operator-state';

/**
 * Mock of the operator console's Support requests (`GET /v1/operator/support-requests`, M6-TOPS-06 follow-up,
 * ED-83), mirroring apps/api/src/operator/operator-support-requests.service.ts: newest first, filters by
 * organisation, category (comma list) and UTC days (both inclusive), a cursor, `400` for a bad value, `401` without
 * an operator session. MOCK DATA: 30 made-up messages over the seeded organisations (more than a page of 25).
 */
type OperatorSupportRequest = components['schemas']['OperatorSupportRequest'];
type Category = OperatorSupportRequest['category'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES: readonly Category[] = ['question', 'problem', 'billing', 'other'];

const PEOPLE: Record<string, { name: string; email: string; roles: string }> = {
  [MOCK_ORGANISATIONS.acme]: {
    name: 'Alice Admin',
    email: 'alice@example.org',
    roles: 'Administrator',
  },
  [MOCK_ORGANISATIONS.globex]: {
    name: 'Hank Scorpio',
    email: 'hank@globex.example',
    roles: 'Administrator',
  },
  [MOCK_ORGANISATIONS.initech]: {
    name: 'Peter Gibbons',
    email: 'peter@initech.example',
    roles: 'Technician (location)',
  },
  [MOCK_ORGANISATIONS.hooli]: {
    name: 'Gavin Belson',
    email: 'gavin@hooli.example',
    roles: 'Administrator, Asset manager',
  },
  [MOCK_ORGANISATIONS.stark]: { name: 'Pepper Potts', email: 'pepper@stark.example', roles: '' },
};

const MESSAGES: Record<Category, string[]> = {
  question: [
    'How do I print a sheet of labels for one room only?',
    'Can a teacher check out a Chromebook cart for a whole week?',
    'Is there a way to import the serial numbers we already have in a spreadsheet?',
  ],
  problem: [
    'Labels print blank on our Brother QL-820 since this morning.\nWe tried two rolls and restarted the printer.\nThe preview in the app looks right.',
    'The phone app says "Could not reach the server" when I scan in the library.',
    'Our stocktake of room 12 shows 4 laptops missing that are on the shelf.',
  ],
  billing: [
    'Please send the invoice for December again, with our purchase order number PO-2026-118.',
    'We would like to move from Starter to Pro at the start of next term.',
  ],
  other: ['Thank you for the quick help last week!', 'Can we get a demo for our district office?'],
};

const ORDER = [
  MOCK_ORGANISATIONS.acme,
  MOCK_ORGANISATIONS.globex,
  MOCK_ORGANISATIONS.acme,
  MOCK_ORGANISATIONS.hooli,
  MOCK_ORGANISATIONS.initech,
  MOCK_ORGANISATIONS.acme,
  MOCK_ORGANISATIONS.stark,
];

/** A stable made-up reference for the n-th message (Crockford base 32). */
function reference(n: number): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let x = 0x2f3a91c + n * 7919;
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out = alphabet[x % 32] + out;
    x = Math.floor(x / 32) + n * 13 + i;
  }
  return `SR-${out}`;
}

/** The seeded messages, newest first (every 9 hours back from now). */
export function mockOperatorSupportRequests(): OperatorSupportRequest[] {
  const organisations = operatorState().organisations;
  const now = Date.now();
  const out: OperatorSupportRequest[] = [];
  for (let n = 0; n < 30; n += 1) {
    const orgId = ORDER[n % ORDER.length]!;
    const org = organisations.find((o) => o.id === orgId);
    if (!org) continue;
    const category = CATEGORIES[(n * 3 + 1) % CATEGORIES.length]!;
    const texts = MESSAGES[category]!;
    const person = PEOPLE[orgId]!;
    out.push({
      id: `0190a6b2-0000-7000-8000-0000005e${n.toString(16).padStart(4, '0')}`,
      reference: reference(n),
      received_at: new Date(now - (n * 9 + 1) * 3_600_000).toISOString(),
      organisation: { id: org.id, name: org.name, slug: org.slug, status: org.status },
      person: {
        id: `0190a6b2-0000-7000-8000-0000005f${n.toString(16).padStart(4, '0')}`,
        ...person,
      },
      category,
      message: texts[n % texts.length]!,
      app_version: n % 3 === 0 ? '0.6.7' : n % 3 === 1 ? '0.6.6' : null,
      user_agent:
        n % 3 === 1
          ? 'AssetTracker/0.6.6 (iPhone; iOS 19.1)'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    });
  }
  return out;
}

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString();

export const operatorSupportRequestHandlers: HttpHandler[] = [
  http.get('/v1/operator/support-requests', ({ request }) => {
    if (!operatorState().session) return problem(401, 'unauthorized', 'Authentication required');
    const params = new URL(request.url).searchParams;
    const limit = Number(params.get('limit') ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return problem(400, 'bad-request', 'limit must be 1-200');
    }
    const organisation = params.get('organisation_id');
    if (organisation && !UUID.test(organisation)) {
      return problem(400, 'bad-request', 'organisation_id must be a UUID');
    }
    const categories = params
      .getAll('category')
      .flatMap((v) => v.split(','))
      .map((v) => v.trim())
      .filter(Boolean);
    if (categories.some((c) => !(CATEGORIES as readonly string[]).includes(c))) {
      return problem(400, 'bad-request', 'Unknown category');
    }
    const from = params.get('from');
    const to = params.get('to');
    if ((from && !DAY.test(from)) || (to && !DAY.test(to)) || (from && to && to < from)) {
      return problem(400, 'bad-request', 'from and to are days, to not before from');
    }
    const all = mockOperatorSupportRequests().filter(
      (r) =>
        (!organisation || r.organisation.id === organisation) &&
        (categories.length === 0 || categories.includes(r.category)) &&
        (!from || r.received_at >= `${from}T00:00:00.000Z`) &&
        (!to || r.received_at < nextDay(to)),
    );
    let offset = 0;
    const cursor = params.get('cursor');
    if (cursor) {
      offset = Number(atob(cursor).replace(/^sr:/, ''));
      if (!Number.isInteger(offset) || offset < 0) {
        return problem(400, 'invalid-cursor', 'Invalid cursor');
      }
    }
    const data = all.slice(offset, offset + limit);
    const hasMore = offset + limit < all.length;
    return HttpResponse.json({
      data,
      page: { next_cursor: hasMore ? btoa(`sr:${offset + limit}`) : null, has_more: hasMore },
    });
  }),
];
