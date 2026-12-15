import { describe, expect, it, vi } from 'vitest';
import type { OutboxDelivery } from '../outbox/index.js';
import { FakeNotifier } from '../ports/fakes.js';
import type { Tx } from '../tenancy/index.js';
import { payloadUser } from './recipients.js';
import { NotificationSubscribers } from './subscribers.js';
import { NOTIFICATION_SUBSCRIPTIONS, type Subscription, sizeText } from './subscriptions.js';
import { CATALOGUES, en, formatDay, renderMore, renderNotification } from './templates.js';
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_KEYS, isNotificationType } from './types.js';

const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const USER = '0192a000-0000-7000-8000-000000000001';

const delivery = (over: Partial<OutboxDelivery> = {}): OutboxDelivery => ({
  id: '0192a000-0000-7000-8000-0000000000e1',
  tenantId: '0192a000-0000-7000-8000-0000000000aa',
  type: 'attachment.infected',
  aggregateType: 'attachment',
  aggregateId: '0192a000-0000-7000-8000-0000000000a1',
  payload: { uploaded_by: USER },
  version: 1,
  createdAt: new Date(),
  attempts: 0,
  ...over,
});

describe('notification types and texts (M2-NOT-01)', () => {
  it('every type is a dotted lower-case key with a title and a body in English', () => {
    for (const type of NOTIFICATION_TYPE_KEYS) {
      expect(type, type).toMatch(EVENT_TYPE);
      expect(en[`notification.${type}.title`], `${type} title`).toBeTruthy();
      expect(en[`notification.${type}.body`], `${type} body`).toBeTruthy();
      const def = NOTIFICATION_TYPES[type];
      expect(def.label.length).toBeGreaterThan(3);
      expect(['immediate', 'digest', 'off']).toContain(def.defaults.email);
    }
  });

  it('has a template for the types other M2 stories emit (low stock, label batch, loans, import)', () => {
    for (const type of [
      'consumable.low_stock',
      'accessory.low_stock',
      'asset_model.low_stock',
      'label.batch.ready',
      'label.batch.failed',
      'loan.overdue',
      'loan.due_soon',
      'import.completed',
    ]) {
      expect(isNotificationType(type), type).toBe(true);
      const text = renderNotification(type as never, 'en', {
        name: 'Toner',
        detail: '3 left.',
        asset: 'LAP-1',
        due_date: '2026-12-01',
        days_overdue: 2,
        borrower: 'Ada',
        escalation: 'Please return it.',
        filename: 'a.csv',
        created: 1,
        updated: 2,
        failed: 0,
      });
      expect(text.title, type).not.toMatch(/[{}]|notification\./);
      expect(text.body, type).not.toMatch(/[{}]|notification\./);
    }
  });

  it('fills placeholders, renders a missing variable as empty and falls back to English', () => {
    const t = renderNotification('attachment.infected', 'ja-JP', {
      filename: 'invoice.pdf',
      signature: 'Eicar',
    });
    expect(t.title).toBe('A file you uploaded was blocked');
    expect(t.body).toContain('"invoice.pdf"');
    expect(t.body).toContain('Eicar');
    const blank = renderNotification('asset.checked_out', 'en', { asset: 'LAP-1' });
    expect(blank.body).toBe('LAP-1 is now assigned to you.');
    expect(Object.keys(CATALOGUES)).toContain('en');
    // step 2 of plan decision 37: a Spanish reader gets the Spanish text, a key it lacks would be English
    expect(renderNotification('asset.checked_out', 'es-MX', { asset: 'LAP-1' }).body).toContain(
      'LAP-1',
    );
    expect(renderNotification('asset.checked_out', 'es-MX', { asset: 'LAP-1' }).body).not.toBe(
      'LAP-1 is now assigned to you.',
    );
    // a language with a catalogue (fr-CA reads fr): its own words, the same placeholders
    const fr = renderNotification('attachment.infected', 'fr-CA', {
      filename: 'facture.pdf',
      signature: 'Eicar',
    });
    expect(fr.title).toBe('Un fichier que vous avez envoyé a été bloqué');
    expect(fr.body).toContain('facture.pdf');
    expect(renderNotification('asset.checked_out', 'hi-IN', { asset: 'LAP-1' }).title).toBe(
      'LAP-1 आपको जारी किया गया',
    );
    // German (0.8.1, beta): its own texts, the same placeholders
    expect(renderNotification('asset.checked_out', 'de-AT', { asset: 'LAP-1' }).title).toBe(
      'LAP-1 wurde an Sie ausgegeben',
    );
    expect(renderMore('en', 12)).toContain('12 more');
  });

  it('keeps the title and body within the column limits', () => {
    const t = renderNotification('attachment.infected', 'en', {
      filename: 'x'.repeat(5000),
      signature: 'y',
    });
    expect(t.body.length).toBeLessThanOrEqual(2000);
    expect(t.title.length).toBeLessThanOrEqual(300);
  });
});

describe('the subscriber mapping table', () => {
  it('maps real outbox event types to registered notification types, once each', () => {
    const seen = new Set<string>();
    for (const sub of NOTIFICATION_SUBSCRIPTIONS) {
      expect(sub.event, sub.event).toMatch(EVENT_TYPE);
      expect(isNotificationType(sub.type), sub.type).toBe(true);
      expect(seen.has(sub.event), `duplicate entry for ${sub.event}`).toBe(false);
      seen.add(sub.event);
    }
    // what main emits today, plus the two events the parallel M2 stories emit
    for (const event of [
      'attachment.infected',
      'asset.checked_out',
      'export.completed',
      'consumable.low_stock',
      'accessory.low_stock',
      'asset_model.low_stock',
      'label.batch.ready',
      'label.batch.failed',
      'loan.overdue',
      'loan.due_soon',
    ]) {
      expect(seen.has(event), event).toBe(true);
    }
  });
});

describe('the storage-over-the-plan reminder (ED-81, 2026-12-10)', () => {
  it('goes to the Administrators with the use, the limit and the day from the payload; the plan link', async () => {
    const sub = NOTIFICATION_SUBSCRIPTIONS.find((s) => s.event === 'plan.storage_over_limit')!;
    expect(sub.type).toBe('plan.storage_over_limit');
    expect(NOTIFICATION_TYPES['plan.storage_over_limit']).toMatchObject({
      roleConfigurable: false,
      defaults: { inApp: true, email: 'immediate' },
    });
    const GB = 1024 ** 3;
    const described = await sub.describe(
      delivery({
        type: 'plan.storage_over_limit',
        aggregateType: 'tenant',
        payload: { plan: 'free', usedBytes: 10 * GB, limitBytes: GB, since: '2026-12-10' },
      }),
      {} as Tx,
    );
    expect(described).toMatchObject({
      vars: { plan: 'Free', used: '10 GB', limit: '1 GB', date: '2026-12-10' },
      entity: { type: 'tenant' },
      link: '/settings/plan',
    });
    const text = renderNotification('plan.storage_over_limit', 'en', described!.vars);
    expect(text.body).toContain('since Dec 10, 2026');
  });
});

describe('NotificationSubscribers.handle', () => {
  const notifier = () => new FakeNotifier();
  const subscribers = (n: FakeNotifier) => new NotificationSubscribers({} as never, n);
  const sub = (over: Partial<Subscription> = {}): Subscription => ({
    event: 'attachment.infected',
    type: 'attachment.infected',
    recipients: payloadUser('uploaded_by'),
    describe: () => Promise.resolve({ vars: { filename: 'a.pdf', signature: 'x' } }),
    ...over,
  });
  const SITE = '0192a000-0000-7000-8000-0000000000c1';
  const OTHER_SITE = '0192a000-0000-7000-8000-0000000000c2';
  /** A fake transaction: the rule, an asset at SITE and the role assignments of the recipients. */
  const txWith = (
    rule: unknown,
    assignments: Array<{
      user_id: string;
      scope_type: string;
      scope_location_id: string | null;
    }> = [],
  ): Tx =>
    ({
      notification_rule: { findFirst: vi.fn().mockResolvedValue(rule) },
      person: { findUnique: vi.fn().mockResolvedValue(null) },
      asset: { findUnique: vi.fn().mockResolvedValue({ location_id: SITE }) },
      location: { findUnique: vi.fn().mockResolvedValue({ ancestor_ids: [SITE] }) },
      role_assignment: {
        findMany: vi.fn().mockResolvedValue(
          assignments.map((a, i) => ({
            id: `ra-${i}`,
            role_id: 'role',
            scope_company_id: null,
            role: { key: 'technician', permissions: ['asset:read'] },
            ...a,
          })),
        ),
      },
    }) as unknown as Tx;

  it('asks the notifier for the recipient the event names, deduplicated by event id', async () => {
    const n = notifier();
    await subscribers(n).handle(sub(), delivery(), txWith(null));
    expect(n.requests).toHaveLength(1);
    expect(n.requests[0]).toMatchObject({
      type: 'attachment.infected',
      recipients: [USER],
      dedupeKey: '0192a000-0000-7000-8000-0000000000e1',
    });
  });

  it('does nothing when the organisation switched the type off', async () => {
    const n = notifier();
    await subscribers(n).handle(sub(), delivery(), txWith({ enabled: false, recipient_roles: [] }));
    expect(n.requests).toEqual([]);
  });

  it('does nothing when there is nobody to tell or nothing to say', async () => {
    const n = notifier();
    await subscribers(n).handle(sub(), delivery({ payload: {} }), txWith(null));
    await subscribers(n).handle(
      sub({ describe: () => Promise.resolve(null) }),
      delivery(),
      txWith(null),
    );
    expect(n.requests).toEqual([]);
  });

  it("uses the entry's own dedupe key, and links and entities when described", async () => {
    const n = notifier();
    await subscribers(n).handle(
      sub({
        dedupe: (e) => `k:${e.aggregateId}`,
        describe: () =>
          Promise.resolve({
            vars: {},
            link: '/assets/view?id=1',
            entity: { type: 'asset', id: USER },
          }),
      }),
      delivery(),
      txWith(null),
    );
    expect(n.requests[0]).toMatchObject({
      dedupeKey: 'k:0192a000-0000-7000-8000-0000000000a1',
      link: '/assets/view?id=1',
      entity: { type: 'asset', id: USER },
    });
  });

  // M2-LOC-03 (ED-26)
  it('does not tell a location-scoped user about an asset outside their scope', async () => {
    const aboutAsset = sub({
      describe: () => Promise.resolve({ vars: {}, entity: { type: 'asset', id: USER } }),
    });
    const outside = notifier();
    await subscribers(outside).handle(
      aboutAsset,
      delivery(),
      txWith(null, [{ user_id: USER, scope_type: 'location', scope_location_id: OTHER_SITE }]),
    );
    expect(outside.requests).toEqual([]);

    const inside = notifier();
    await subscribers(inside).handle(
      aboutAsset,
      delivery(),
      txWith(null, [{ user_id: USER, scope_type: 'location', scope_location_id: SITE }]),
    );
    expect(inside.requests[0]).toMatchObject({ recipients: [USER] });

    const orgWide = notifier();
    await subscribers(orgWide).handle(
      aboutAsset,
      delivery(),
      txWith(null, [
        { user_id: USER, scope_type: 'location', scope_location_id: OTHER_SITE },
        { user_id: USER, scope_type: 'tenant', scope_location_id: null },
      ]),
    );
    expect(orgWide.requests[0]).toMatchObject({ recipients: [USER] });
  });
});

describe('sizes in mails and the bell (B.60)', () => {
  it('uses the decimal units and rounding of the web, so one file reads one size everywhere', () => {
    expect(sizeText(null)).toBe('0 B');
    expect(sizeText(512n)).toBe('512 B');
    expect(sizeText(1500n)).toBe('1.5 KB');
    // the archive of the checklist run: 150 KB on the screen, so 150 KB in the mail (it said 147 KB)
    expect(sizeText(150_233n)).toBe('150 KB');
    expect(sizeText(2_400_000n)).toBe('2.4 MB');
    expect(sizeText(125_000_000n)).toBe('125 MB');
    expect(sizeText(3_900_000_000n)).toBe('3.9 GB');
  });
});

describe('notification dates (B.64): written as the screens write them', () => {
  it('formats the day variables like the web ("Dec 17, 2026"), in English for a locale without a catalogue', () => {
    expect(formatDay('2026-12-17', 'en')).toBe('Dec 17, 2026');
    expect(formatDay('2026-01-01', null)).toBe('Jan 1, 2026');
    expect(formatDay('not a day', 'en')).toBe('not a day');
    const lic = renderNotification('license.expiring', 'ja-JP', {
      name: 'Zoom Pro',
      date: '2026-12-17',
      when: 'in 10 days',
      seats: '0 of 5 seats are in use.',
    });
    expect(lic.body).toBe(
      'Zoom Pro ends on Dec 17, 2026 (in 10 days). 0 of 5 seats are in use. Renew it or plan the change.',
    );
    const warranty = renderNotification('asset.warranty_expiring', 'en', {
      asset: 'MON00033',
      date: '2026-12-27',
      when: 'in 20 days',
    });
    expect(warranty.body).toContain('ends on Dec 27, 2026 (in 20 days)');
    const loan = renderNotification('loan.due_soon', 'en', {
      asset: 'LAP-1',
      due_date: '2026-12-01',
    });
    expect(loan.body).toBe('LAP-1 is due back on Dec 1, 2026.');
  });
});

describe('phrases with a number or a day are written per recipient (0.8.1)', () => {
  const en_IN = { language: 'en', locale: 'en-IN' };
  const de = { language: 'de', locale: 'de-DE' };
  const fr = { language: 'fr', locale: 'fr-FR' };
  const es = { language: 'es', locale: 'es-ES' };
  const hi = { language: 'hi', locale: 'hi-IN' };

  it('licence expiry: {when} and {seats} from days_left, seats_used and seats_total, with plural forms', () => {
    const vars = {
      name: 'Zoom Pro',
      date: '2026-12-17',
      days_left: 10,
      seats_used: 0,
      seats_total: 5,
    };
    expect(renderNotification('license.expiring', en_IN, vars).body).toBe(
      'Zoom Pro ends on 17 Dec 2026 (in 10 days). 0 of 5 seats are in use. Renew it or plan the change.',
    );
    const one = renderNotification('license.expiring', 'en', {
      ...vars,
      days_left: 1,
      seats_used: 1,
      seats_total: 1,
    });
    expect(one.body).toContain('(tomorrow). 1 of 1 seat is in use.');
    expect(renderNotification('license.expiring', 'en', { ...vars, days_left: 0 }).body).toContain(
      '(today)',
    );
    const german = renderNotification('license.expiring', de, { ...vars, seats_total: 1200 });
    expect(german.body).toBe(
      'Zoom Pro endet am 17.12.2026 (in 10 Tagen). 0 von 1.200 Lizenzplätzen belegt. Verlängern Sie sie oder planen Sie den Wechsel.',
    );
    expect(renderNotification('license.expiring', hi, vars).body).toContain('(10 दिनों में)');
    expect(
      renderNotification('asset.warranty_expiring', es, {
        asset: 'MON-1',
        date: '2026-12-27',
        days_left: 1,
      }).body,
    ).toContain('(mañana)');
  });

  it("checked out: {due} from the expected return day, in the reader's words and format", () => {
    expect(
      renderNotification('asset.checked_out', 'en', { asset: 'LAP-1', due_on: '2026-12-20' }).body,
    ).toBe('LAP-1 is now assigned to you. Expected back by Dec 20, 2026.');
    expect(
      renderNotification('asset.checked_out', de, { asset: 'LAP-1', due_on: '2026-12-20' }).body,
    ).toBe('LAP-1 ist Ihnen jetzt zugewiesen. Rückgabe erwartet bis 20.12.2026.');
    // no day: nothing about a return
    expect(renderNotification('asset.checked_out', 'en', { asset: 'LAP-1' }).body).toBe(
      'LAP-1 is now assigned to you.',
    );
  });

  it('low stock: {detail} from quantity and minimum (the three kinds), Spanish one and other', () => {
    expect(
      renderNotification('consumable.low_stock', 'en', { name: 'Toner', quantity: 5, minimum: 5 })
        .body,
    ).toContain('5 left (minimum 5).');
    expect(
      renderNotification('accessory.low_stock', 'en', { name: 'Mouse', quantity: 2, minimum: 2 })
        .body,
    ).toContain('2 available (minimum 2).');
    expect(
      renderNotification('asset_model.low_stock', 'en', { name: 'X1', quantity: 2, minimum: 2 })
        .body,
    ).toContain('2 in stock (minimum 2).');
    expect(
      renderNotification('consumable.low_stock', es, { name: 'Tóner', quantity: 1, minimum: 5 })
        .body,
    ).toContain('Queda 1 (mínimo 5).');
    expect(
      renderNotification('consumable.low_stock', es, { name: 'Tóner', quantity: 3, minimum: 5 })
        .body,
    ).toContain('Quedan 3 (mínimo 5).');
  });

  it('overdue: {escalation} from days_overdue (none under a week)', () => {
    const vars = { asset: 'LAP-1', due_date: '2026-12-01', borrower: 'Ada' };
    expect(renderNotification('loan.overdue', 'en', { ...vars, days_overdue: 3 }).body).toMatch(
      /Borrower: Ada\.$/,
    );
    expect(renderNotification('loan.overdue', 'en', { ...vars, days_overdue: 8 }).body).toContain(
      'more than a week overdue',
    );
    expect(renderNotification('loan.overdue', 'en', { ...vars, days_overdue: 15 }).body).toContain(
      'more than two weeks overdue: please return it now.',
    );
    expect(renderNotification('loan.overdue', fr, { ...vars, days_overdue: 15 }).body).toContain(
      'deux semaines de retard',
    );
  });

  it('audit retention: {months_text} from months, and the notice day in the regional format', () => {
    const vars = { plan: 'Free', months: 1, purge_from: '2027-01-15' };
    expect(renderNotification('plan.audit_retention_reduced', 'en', vars).title).toBe(
      'Your audit log will be kept for 1 month from Jan 15, 2027',
    );
    expect(
      renderNotification('plan.audit_retention_reduced', de, { ...vars, months: 12 }).title,
    ).toBe('Ihr Audit-Protokoll wird ab 15.01.2027 für 12 Monate aufbewahrt');
  });

  it('a phrase given as text (a caller of before) is kept as it is', () => {
    expect(
      renderNotification('consumable.low_stock', 'en', { name: 'Toner', detail: '3 left.' }).body,
    ).toBe('Toner is at or below its reorder level. 3 left.');
  });

  it('numbers are written in the regional format', () => {
    expect(
      renderNotification('export.completed', de, { filename: 'a.csv', rows: 12345 }).body,
    ).toContain('(12.345 Zeilen)');
    expect(renderMore(en_IN, 123456)).toContain('1,23,456 more');
  });
});
