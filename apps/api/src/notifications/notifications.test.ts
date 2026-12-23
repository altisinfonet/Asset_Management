import { describe, expect, it, vi } from 'vitest';
import type { OutboxDelivery } from '../outbox/index.js';
import { FakeNotifier } from '../ports/fakes.js';
import type { Tx } from '../tenancy/index.js';
import { ORG_ONLY_PERMISSIONS } from '../auth/index.js';
import { CHANNEL_ALERT_TYPES, isChannelAlertType } from './channels/catalogue.js';
import type { ChannelRouter } from './channels/router.js';
import { payloadUser, usersWithPermission } from './recipients.js';
import { NotificationSubscribers } from './subscribers.js';
import { NOTIFICATION_SUBSCRIPTIONS, type Subscription, webhookHost } from './subscriptions.js';
import {
  CATALOGUES,
  en,
  fileSizeText,
  formatDay,
  formatInstantUtc,
  renderMore,
  renderNotification,
  storageText,
} from './templates.js';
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
      // a body that depends on a number has plural forms instead (0.8.2)
      expect(
        en[`notification.${type}.body`] ?? en[`notification.${type}.body_other`],
        `${type} body`,
      ).toBeTruthy();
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

describe('what a team channel may show (ED-108)', () => {
  const ID = '0192a000-0000-7000-8000-0000000000d1';
  const named = { name: 'Toner', seats: 3, expiration_date: new Date('2027-01-31') };
  /** Every record an entry reads, with a person's and an asset's name where there is one. */
  const tx = {
    assignment: {
      findUnique: vi.fn().mockResolvedValue({
        asset_id: ID,
        person_id: ID,
        expected_return: new Date('2026-12-02'),
        checked_in_at: null,
      }),
    },
    asset: {
      findUnique: vi.fn().mockResolvedValue({
        id: ID,
        asset_tag: 'CB-014',
        name: 'Chromebook',
        warranty_end: new Date('2027-02-28'),
        archived_at: null,
      }),
    },
    person: { findUnique: vi.fn().mockResolvedValue({ display_name: 'Asha Roy' }) },
    webhook_endpoint: {
      findUnique: vi.fn().mockResolvedValue({
        id: ID,
        url: 'https://hooks.example.com/services/secret',
        status: 'paused',
        consecutive_failures: 5,
      }),
    },
    attachment: {
      findFirst: vi.fn().mockResolvedValue({
        filename: 'asha-roy-id.pdf',
        scan_detail: 'Eicar',
        entity_type: 'person',
        entity_id: ID,
      }),
    },
    consumable: {
      findUnique: vi.fn().mockResolvedValue({ id: ID, ...named, qty_on_hand: 1, min_qty: 2 }),
    },
    license: {
      findUnique: vi.fn().mockResolvedValue({ id: ID, ...named, archived_at: null }),
    },
    license_seat: { count: vi.fn().mockResolvedValue(1) },
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { id: ID, name: 'Toner', min_qty: 2, available: 1, min_in_stock: 2, in_stock: 1 },
      ]),
  } as unknown as Tx;
  const describedFor = (type: string) =>
    NOTIFICATION_SUBSCRIPTIONS.find((s) => s.type === type)!.describe(
      delivery({ type, aggregateId: ID, payload: { assignmentId: ID, daysOverdue: 3 } }),
      tx,
    );

  it('an overdue loan shows the asset tag and the day, once per loan', async () => {
    expect((await describedFor('loan.overdue'))!.channel).toEqual({
      asset: 'CB-014',
      due_date: '2026-12-02',
    });
    const overdue = NOTIFICATION_SUBSCRIPTIONS.find((s) => s.type === 'loan.overdue')!;
    const day = (alertDate: string) =>
      overdue.channelDedupe!(delivery({ payload: { assignmentId: ID, alertDate } }));
    expect(day('2026-12-03')).toBe(`loan.overdue:${ID}`);
    expect(day('2026-12-04')).toBe(day('2026-12-03'));
  });

  it('every team alert, and no other type, has channel values without a name of a person or file', async () => {
    for (const type of CHANNEL_ALERT_TYPES) {
      const channel = (await describedFor(type))!.channel;
      expect(channel, type).toBeDefined();
      for (const key of ['borrower', 'filename', 'signature', 'name_of_person', 'user'])
        expect(Object.keys(channel!), type).not.toContain(key);
      expect(JSON.stringify(channel), type).not.toMatch(/Asha|Chromebook|asha-roy|secret/);
    }
    expect((await describedFor('attachment.infected'))!.channel).toEqual({});
    expect((await describedFor('webhook_endpoint.paused'))!.channel).toEqual({
      host: 'hooks.example.com',
    });
    for (const sub of NOTIFICATION_SUBSCRIPTIONS) {
      if (!isChannelAlertType(sub.type)) expect(sub.channelDedupe, sub.type).toBeUndefined();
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
      vars: { plan: 'Free', used_bytes: 10 * GB, limit_bytes: GB, date: '2026-12-10' },
      entity: { type: 'tenant' },
      link: '/settings/plan',
    });
    const text = renderNotification('plan.storage_over_limit', 'en', described!.vars);
    expect(text.body).toContain('since Dec 10, 2026');
    expect(text.body).toContain('stores 10 GB of files and the Free plan includes 1 GB');
    // the sizes in the recipient's regional format (0.8.2)
    const german = renderNotification(
      'plan.storage_over_limit',
      { language: 'de', locale: 'de-DE' },
      { ...described!.vars, used_bytes: 1.5 * GB },
    );
    expect(german.body.replace(/\s/g, ' ')).toContain('1,5 GB');
  });
});

describe('NotificationSubscribers.handle', () => {
  const notifier = () => new FakeNotifier();
  const router = { route: vi.fn() };
  const subscribers = (n: FakeNotifier) =>
    new NotificationSubscribers({} as never, n, router as unknown as ChannelRouter);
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

  // ED-108
  it('routes a team alert to the channels, also when no user is a recipient', async () => {
    const tx = txWith(null);
    const overdue = sub({
      event: 'loan.overdue',
      type: 'loan.overdue',
      recipients: () => Promise.resolve([]),
      describe: () =>
        Promise.resolve({ vars: {}, channel: { asset: 'CB-014' }, link: '/assets/view?id=1' }),
      dedupe: () => 'per-day',
      channelDedupe: () => 'per-loan',
    });
    router.route.mockClear();
    await subscribers(notifier()).handle(overdue, delivery(), tx);
    expect(router.route).toHaveBeenCalledWith(tx, {
      type: 'loan.overdue',
      vars: { asset: 'CB-014' },
      link: '/assets/view?id=1',
      dedupeKey: 'per-loan',
    });

    // without `channelDedupe`: the entry's `dedupe`, else the event id
    router.route.mockClear();
    const { channelDedupe: _own, ...plain } = overdue;
    await subscribers(notifier()).handle(plain, delivery(), tx);
    const { dedupe: _daily, ...bare } = plain;
    await subscribers(notifier()).handle(bare, delivery(), tx);
    expect(router.route.mock.calls.map((c) => (c[1] as { dedupeKey: string }).dedupeKey)).toEqual([
      'per-day',
      delivery().id,
    ]);

    // the rule switched off, or a type that is not a team alert: nothing to a channel
    router.route.mockClear();
    await subscribers(notifier()).handle(
      overdue,
      delivery(),
      txWith({ enabled: false, recipient_roles: [] }),
    );
    await subscribers(notifier()).handle(
      { ...overdue, type: 'loan.due_soon' },
      delivery(),
      txWith(null),
    );
    expect(router.route).not.toHaveBeenCalled();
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

  // security review 2026-12-16 (AUDIT B.109): a subject that is not location-bound
  it('tells a location-scoped user about an organisation-wide subject only when addressed personally', async () => {
    const aboutWebhook = (recipients: Subscription['recipients']) =>
      sub({
        recipients,
        describe: () =>
          Promise.resolve({ vars: {}, entity: { type: 'webhook_endpoint', id: USER } }),
      });
    const scopedAdmin = [{ user_id: USER, scope_type: 'location', scope_location_id: SITE }];
    const holders = notifier();
    await subscribers(holders).handle(
      aboutWebhook(() => Promise.resolve([USER])),
      delivery(),
      txWith(null, scopedAdmin),
    );
    expect(holders.requests).toEqual([]);

    const own = notifier();
    await subscribers(own).handle(
      aboutWebhook(payloadUser('uploaded_by')),
      delivery(),
      txWith(null, scopedAdmin),
    );
    expect(own.requests[0]).toMatchObject({ recipients: [USER] });

    // re-addressed to a role by an administrator: never personal
    const readdressed = notifier();
    const roleTx = txWith({ enabled: true, recipient_roles: ['tenant_admin'] }, scopedAdmin);
    Object.assign(roleTx, { $queryRaw: vi.fn().mockResolvedValue([{ id: USER }]) });
    await subscribers(readdressed).handle(
      { ...aboutWebhook(payloadUser('uploaded_by')), type: 'license.expiring' },
      delivery(),
      roleTx,
    );
    expect(readdressed.requests).toEqual([]);

    const orgWide = notifier();
    await subscribers(orgWide).handle(
      aboutWebhook(() => Promise.resolve([USER])),
      delivery(),
      txWith(null, [{ user_id: USER, scope_type: 'tenant', scope_location_id: null }]),
    );
    expect(orgWide.requests[0]).toMatchObject({ recipients: [USER] });
  });
});

describe('holders of a permission (security review 2026-12-16, AUDIT B.109)', () => {
  const tx = (rows: Array<{ id: string; permissions: string[]; scope_type: string }>) =>
    ({ $queryRaw: vi.fn().mockResolvedValue(rows) }) as unknown as Tx;
  const LOC_ADMIN = '0192a000-0000-7000-8000-000000000002';
  const rows = [
    { id: USER, permissions: ['*'], scope_type: 'tenant' },
    { id: LOC_ADMIN, permissions: ['*'], scope_type: 'location' },
  ];

  it('a location-scoped grant never holds an organisation-only permission', async () => {
    for (const permission of ORG_ONLY_PERMISSIONS) {
      expect(await usersWithPermission(tx(rows), permission), permission).toEqual([USER]);
    }
  });

  it('a location-scoped grant holds the permissions a site can bound', async () => {
    expect((await usersWithPermission(tx(rows), 'consumable:manage')).sort()).toEqual(
      [USER, LOC_ADMIN].sort(),
    );
    expect(
      await usersWithPermission(
        tx([{ id: LOC_ADMIN, permissions: ['user:*'], scope_type: 'location' }]),
        'user:manage',
      ),
    ).toEqual([]);
  });

  it('the webhook notification names the host of the URL only', () => {
    expect(webhookHost('https://hooks.example.com:8443/services/abc?token=x')).toBe(
      'hooks.example.com:8443',
    );
    expect(webhookHost('https://user:pw@hooks.example.com/x')).toBe('hooks.example.com');
    expect(webhookHost('not a url')).toBe('');
  });
});

describe('sizes in mails and the bell (B.60)', () => {
  it('uses the decimal units, rounding and unit names of the web, so one file reads one size everywhere', () => {
    const sp = (text: string) => text.replace(/\s/g, ' ');
    expect(fileSizeText(0, 'en')).toBe('0 bytes');
    expect(fileSizeText(512, 'en')).toBe('512 bytes');
    expect(fileSizeText(1500, 'en')).toBe('1.5 kB');
    // the archive of the checklist run: 150 kB on the screen, so 150 kB in the mail (it said 147 KB)
    expect(fileSizeText(150_233, 'en')).toBe('150 kB');
    expect(fileSizeText(2_400_000, 'en')).toBe('2.4 MB');
    expect(fileSizeText(125_000_000, 'en')).toBe('125 MB');
    expect(fileSizeText(3_900_000_000, 'en')).toBe('3.9 GB');
    // 0.8.2: in the recipient's regional format
    expect(sp(fileSizeText(2_400_000, 'de-DE'))).toBe('2,4 MB');
    expect(sp(fileSizeText(2_400_000, 'fr-FR'))).toBe('2,4 Mo');
    // storage of the plan: binary units, like the web's plan pages
    expect(storageText(1024 ** 3, 'en')).toBe('1 GB');
    expect(sp(storageText(1.5 * 1024 ** 3, 'de-DE'))).toBe('1,5 GB');
    expect(storageText(512 * 1024 ** 2, 'en-IN')).toBe('512 MB');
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

  it('a title or body with a number has plural forms (0.8.2): labels, days overdue, items, rows, the digest', () => {
    expect(renderNotification('label.batch.ready', 'en', { count: 1 }).body).toBe(
      'Your batch of 1 label is ready to print. The file is removed after it expires.',
    );
    expect(renderNotification('label.batch.ready', en_IN, { count: 1200 }).body).toContain(
      'Your batch of 1,200 labels is ready',
    );
    const loan = { asset: 'LAP-1', due_date: '2026-12-01', borrower: 'Ada' };
    expect(renderNotification('loan.overdue', 'en', { ...loan, days_overdue: 1 }).body).toBe(
      'LAP-1 was due back on Dec 1, 2026 and is 1 day overdue. Borrower: Ada.',
    );
    expect(renderNotification('loan.overdue', 'en', { ...loan, days_overdue: 3 }).body).toContain(
      'is 3 days overdue',
    );
    expect(renderNotification('loan.overdue', fr, { ...loan, days_overdue: 3 }).body).toContain(
      '3 jours de retard',
    );
    const gone = { name: 'Ada', erase_on: '2027-01-01' };
    expect(renderNotification('user.account_deleted', 'en', { ...gone, items: 1 }).body).toContain(
      '1 item is still checked out to them',
    );
    expect(renderNotification('user.account_deleted', de, { ...gone, items: 2 }).body).toContain(
      '2 Assets sind noch',
    );
    expect(renderNotification('export.completed', 'en', { filename: 'a.csv', rows: 1 }).body).toBe(
      'a.csv (1 row) is ready to download. The file is removed after 24 hours.',
    );
    expect(renderNotification('digest', 'en', { count: 1 }).title).toBe(
      'Your daily digest: 1 notification',
    );
    expect(renderNotification('digest', es, { count: 5 }).title).toBe(
      'Su resumen diario: 5 notificaciones',
    );
    expect(
      renderNotification('webhook_endpoint.paused', 'en', { url: 'u', failures: 1, error: 'e' })
        .body,
    ).toContain('(1 failed attempt in a row');
    // a caller of before that passes the number as text still gets a sentence
    expect(renderNotification('label.batch.ready', 'en', { count: '7' }).body).toContain(
      'Your batch of 7 labels',
    );
  });

  it("the support session's level and end, and the sizes, in the recipient's words and format (0.8.2)", () => {
    const vars = { operator: 'Sam', reason: 'Ticket 42', ends_at_iso: '2026-12-17T14:30:00.000Z' };
    const english = renderNotification('support.session_started', 'en', {
      ...vars,
      access: 'read_only',
    });
    expect(english.body).toContain('a support session (read-only)');
    expect(english.body).toContain('It ends at Dec 17, 2026, 14:30 UTC at the latest.');
    const german = renderNotification('support.session_started', de, {
      ...vars,
      access: 'allow_changes',
    });
    expect(german.body).toContain('(mit Änderungen)');
    expect(german.body).toContain('17.12.2026, 14:30 UTC');
    expect(formatInstantUtc('not a time', 'en')).toBe('not a time');
    expect(
      renderNotification('data_export.ready', fr, {
        organisation: 'Acme',
        size_bytes: 2_400_000,
        days: 7,
      }).body.replace(/\s/g, ' '),
    ).toContain('(2,4 Mo)');
  });

  it("a value the record no longer has is worded in the recipient's language (0.8.2)", () => {
    expect(renderNotification('attachment.infected', 'en', {}).body).toBe(
      '"the file" was removed because the virus scan found a virus. Nothing was attached to your record.',
    );
    expect(renderNotification('data_export.failed', fr, {}).body).toContain(
      'Une erreur inattendue',
    );
    expect(
      renderNotification('loan.overdue', 'en', {
        asset: 'LAP-1',
        due_date: '2026-12-01',
        days_overdue: 2,
      }).body,
    ).toContain('Borrower: unknown.');
    expect(renderNotification('plan.payment_failed', 'en', { plan: '' }).body).toContain(
      'The card payment of the plan did not go through. The plan keeps working until the end of the grace period;',
    );
  });
});

describe('Bengali notifications (ED-106): Latin digits in every value', () => {
  const bn = { language: 'bn', locale: 'bn-IN' };
  const BENGALI_DIGIT = /[০-৯]/;

  it('writes days, numbers, sizes and instants of a Bengali regional format with 0-9', () => {
    for (const locale of ['bn-IN', 'bn-BD']) {
      const day = formatDay('2026-12-17', locale);
      expect(day).toContain('2026');
      expect(day).toContain('17');
      expect(day).not.toMatch(BENGALI_DIGIT);
      expect(fileSizeText(2_400_000, locale)).not.toMatch(BENGALI_DIGIT);
      expect(storageText(5 * 1024 ** 3, locale)).toContain('5');
      expect(storageText(5 * 1024 ** 3, locale)).not.toMatch(BENGALI_DIGIT);
      const instant = formatInstantUtc('2026-12-17T14:30:00Z', locale);
      expect(instant).toContain('14:30');
      expect(instant).not.toMatch(BENGALI_DIGIT);
    }
    // other languages unchanged
    expect(formatDay('2026-12-17', 'en')).toBe('Dec 17, 2026');
  });

  it('renders a Bengali notification with its plural forms and Latin digits', () => {
    const lic = renderNotification('license.expiring', bn, {
      name: 'Zoom Pro',
      date: '2026-12-17',
      days_left: 10,
      seats_used: 0,
      seats_total: 5,
    });
    expect(lic.title).toBe('লাইসেন্সের মেয়াদ শেষ হচ্ছে: Zoom Pro');
    expect(lic.body).toContain('10 দিনের মধ্যে');
    expect(lic.body).toContain('5টি সিটের মধ্যে 0টি');
    expect(lic.body).toContain('2026');
    expect(`${lic.title} ${lic.body}`).not.toMatch(BENGALI_DIGIT);
    expect(renderMore(bn, 1234)).toContain('1,234');
  });
});
