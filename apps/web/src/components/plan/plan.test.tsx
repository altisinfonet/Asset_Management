import { ApiError } from '@assettracker/api-client';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/components/app-shell/app-shell';
import { createTranslator } from '@/i18n';
import { toUiError } from '@/lib/api';
import { planLimitText, storageSize, uiErrorText } from '@/lib/error-text';
import { formatPrice } from '@/lib/money';
import { moduleOpen, shareOf, type OrganisationPlan } from '@/lib/plan/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { planView } from '@/mocks/plan-handlers';
import { server } from '@/mocks/server';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { planWarningLines } from './plan-banner';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const { t, formatNumber, formatDate } = createTranslator({ locale: 'en' });

function setMockPlan(plan: Record<string, unknown>) {
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan }));
}

function planLimitError(extra: Record<string, unknown>) {
  return new ApiError('Plan limit reached', 403, {
    type: 'x',
    title: 'Plan limit reached',
    status: 403,
    code: 'plan-limit-reached',
    detail: 'detail from the server',
    ...extra,
  });
}

describe('plan helpers (ED-77)', () => {
  it('a plan-limit problem reads the same sentence on every screen, per limit', () => {
    const assets = toUiError(planLimitError({ limit_type: 'assets', limit: 250, current: 250 }));
    expect(assets.planLimit).toMatchObject({
      code: 'plan-limit-reached',
      limitType: 'assets',
      limit: 250,
    });
    expect(uiErrorText(t, assets)).toBe(
      'Your plan allows 250 active assets. Retire assets or upgrade.',
    );
    const licences = toUiError(planLimitError({ limit_type: 'licenses', limit: 25 }));
    expect(planLimitText(t, licences)).toBe(
      'Your plan allows 25 software licences. Archive licences or upgrade.',
    );
    const users = toUiError(planLimitError({ limit_type: 'users', limit: 10 }));
    expect(planLimitText(t, users)).toBe('Your plan allows 10 users. Remove users or upgrade.');
    const feature = toUiError(
      new ApiError('Not in plan', 403, {
        status: 403,
        code: 'plan-feature',
        feature: 'location_scoping',
      }),
    );
    expect(uiErrorText(t, feature)).toBe('This is not included in your plan.');
    // any other 403 is untouched
    const forbidden = toUiError(new ApiError('Forbidden', 403, { status: 403, code: 'forbidden' }));
    expect(forbidden.planLimit).toBeUndefined();
    expect(planLimitText(t, forbidden)).toBeNull();
  });

  it('the mock offers carry every field of the contract: features, add-ons, API rate, agreement', () => {
    const offers = Object.fromEntries(planView().offers.map((o) => [o.key, o]));
    expect(Object.keys(offers)).toEqual(['free', 'starter', 'pro', 'enterprise']);
    for (const o of Object.values(offers)) {
      expect(Object.keys(o).sort()).toEqual(
        [
          'addons_allowed',
          'api_requests_per_minute',
          'by_agreement',
          'checkout',
          'features',
          'includes',
          'key',
          'limits',
          'name',
          'price',
          'prices',
          'quotas',
        ].sort(),
      );
      expect(o.price).toBeNull();
      // the fake provider has no Razorpay prices (ED-79)
      expect(o.prices).toBeNull();
    }
    expect(offers.free).toMatchObject({
      features: { location_scoping: false, saml: false },
      addons_allowed: [],
      api_requests_per_minute: 60,
      limits: { assets: 250, users: null, licenses: 25 },
    });
    expect(offers.pro).toMatchObject({
      features: { location_scoping: true, saml: false },
      addons_allowed: ['saml'],
      api_requests_per_minute: 600,
    });
    expect(offers.enterprise).toMatchObject({
      features: { location_scoping: true, saml: true },
      api_requests_per_minute: null,
      by_agreement: true,
      checkout: false,
    });
  });

  it('module flags: an item of a module the plan leaves out is not open; unknown ids and plans are', () => {
    const modules = { ...planView().modules, stocktake: false, reports: false };
    expect(moduleOpen('stocktake', modules)).toBe(false);
    expect(moduleOpen('reports', modules)).toBe(false);
    expect(moduleOpen('repairs', modules)).toBe(true);
    expect(moduleOpen('assets', modules)).toBe(true);
    expect(moduleOpen('stocktake', undefined)).toBe(true);
    expect(shareOf(225, 250)).toBe(0.9);
    expect(shareOf(10, null)).toBe(0);
  });

  it('warning lines: at the limit before near it, with the numbers and the plan', () => {
    const plan: OrganisationPlan = {
      ...planView(),
      plan: { key: 'free', name: 'Free' },
      limits: { assets: 250, users: null, licenses: 25, storage_bytes: 1024 ** 3 },
      usage: { active_assets: 230, users: 4, licenses: 25, storage_bytes: 0 },
      warnings: ['assets_near_limit', 'licenses_at_limit'],
    };
    const lines = planWarningLines(plan, t, formatNumber, formatDate);
    expect(lines.map((l) => l.key)).toEqual(['licenses_at_limit', 'assets_near_limit']);
    expect(lines[1]!.text).toBe('You are using 230 of 250 active assets on the Free plan.');
  });

  it('warning lines without the counts (people who are not administrators get usage null)', () => {
    const plan: OrganisationPlan = {
      ...planView(),
      plan: { key: 'free', name: 'Free' },
      limits: { assets: 250, users: null, licenses: 25, storage_bytes: 1024 ** 3 },
      usage: null,
      contract: null,
      warnings: ['assets_near_limit', 'licenses_at_limit'],
    };
    const lines = planWarningLines(plan, t, formatNumber, formatDate);
    expect(lines.map((l) => l.text)).toEqual([
      'Your plan allows 25 software licences. Archive licences or upgrade.',
      'Your organisation is close to the 250 active assets its Free plan allows.',
    ]);
  });
});

describe('plan limits (ED-81)', () => {
  it('storage warnings say sizes, and a shorter audit log is announced with its date', () => {
    const plan: OrganisationPlan = {
      ...planView(),
      plan: { key: 'free', name: 'Free' },
      limits: { assets: 250, users: null, licenses: 25, storage_bytes: 1024 ** 3 },
      usage: { active_assets: 10, users: 4, licenses: 1, storage_bytes: 1000 * 1024 ** 2 },
      audit_retention: {
        max_months: 1,
        in_force_months: 36,
        pending: { months: 1, purge_from: '2027-01-09' },
      },
      warnings: ['storage_near_limit', 'audit_retention_reducing'],
    };
    const lines = planWarningLines(plan, t, formatNumber, formatDate);
    expect(lines.map((l) => l.text)).toEqual([
      'You are using 1,000 MB of the 1 GB of files on the Free plan.',
      `From ${formatDate('2027-01-09')} your Free plan keeps the audit log for 1 month; older entries are then deleted.`,
    ]);
    const full = planWarningLines(
      { ...plan, warnings: ['storage_at_limit'] },
      t,
      formatNumber,
      formatDate,
    );
    expect(full[0]).toMatchObject({
      tone: 'danger',
      text: 'Your plan includes 1 GB of files. Delete files or upgrade.',
    });
  });

  it('over the storage since a day is its own line with the date, the use and the limit', () => {
    const plan: OrganisationPlan = {
      ...planView(),
      plan: { key: 'free', name: 'Free' },
      limits: { assets: 250, users: null, licenses: 25, storage_bytes: 1024 ** 3 },
      usage: { active_assets: 10, users: 4, licenses: 1, storage_bytes: 9.4 * 1024 ** 3 },
      storage_over_since: '2026-11-20T06:00:00.000Z',
      warnings: ['storage_over_limit'],
    };
    const [line] = planWarningLines(plan, t, formatNumber, formatDate);
    expect(line).toMatchObject({ key: 'storage_over_limit', tone: 'warning' });
    expect(line!.text).toBe(
      `Over your plan's file storage since ${formatDate('2026-11-20T06:00:00.000Z')}: 9.4 GB of the 1 GB the Free plan includes. Nothing is deleted, but new files cannot be uploaded. Delete files or upgrade.`,
    );
    // people who are not administrators get no counts
    const [short] = planWarningLines({ ...plan, usage: null }, t, formatNumber, formatDate);
    expect(short!.text).toBe(
      `Your organisation has been over its plan's file storage since ${formatDate('2026-11-20T06:00:00.000Z')}. New files cannot be uploaded. Ask an Administrator to delete files or upgrade.`,
    );
  });

  // ED-94 (M6-TOPS-05): 12 months over and the clean-up switched on: the day the oldest files go
  it('over the storage for 12 months names the day the oldest files are removed', () => {
    const plan: OrganisationPlan = {
      ...planView(),
      plan: { key: 'free', name: 'Free' },
      limits: { assets: 250, users: null, licenses: 25, storage_bytes: 1024 ** 3 },
      usage: { active_assets: 10, users: 4, licenses: 1, storage_bytes: 9.4 * 1024 ** 3 },
      storage_over_since: '2025-11-20T06:00:00.000Z',
      storage_cleanup_on: '2026-12-20',
      warnings: ['storage_over_limit'],
    };
    const [line] = planWarningLines(plan, t, formatNumber, formatDate);
    expect(line!.text).toBe(
      `Over your plan's file storage since ${formatDate('2025-11-20T06:00:00.000Z')}: 9.4 GB of the 1 GB the Free plan includes. From ${formatDate('2026-12-20')} the oldest files are removed until the organisation is within the limit; a data export is made first. Delete files or upgrade before then.`,
    );
    const [short] = planWarningLines({ ...plan, usage: null }, t, formatNumber, formatDate);
    expect(short!.text).toContain(`From ${formatDate('2026-12-20')} its oldest files are removed.`);
  });

  it('a storage refusal is worded like a plan limit, with the size', () => {
    expect(storageSize(1024 ** 3)).toBe('1 GB');
    expect(storageSize(1.5 * 1024 ** 3)).toBe('1.5 GB');
    expect(storageSize(512 * 1024 ** 2)).toBe('512 MB');
    // the reader's regional format (0.8.2): "1,5 GB" in German, "1,5 Go" in French (Intl's space is a no-break one)
    expect(storageSize(1.5 * 1024 ** 3, 'de-DE').replace(/\s/g, ' ')).toBe('1,5 GB');
    expect(storageSize(1.5 * 1024 ** 3, 'fr-FR').replace(/\s/g, ' ')).toBe('1,5 Go');
    expect(
      planLimitText(t, {
        kind: 'forbidden',
        messageKey: 'error.forbidden',
        fieldErrors: [],
        planLimit: { code: 'storage-limit-reached', limitType: 'storage', limit: 1024 ** 3 },
      }),
    ).toBe('Your plan includes 1 GB of files. Delete files or upgrade.');
    // the size and the limit follow the reader's regional format, which `t` carries (0.8.2)
    const german = createTranslator({ locale: 'de-DE' }).t;
    const storage = (limit: number) =>
      planLimitText(german, {
        kind: 'forbidden',
        messageKey: 'error.forbidden',
        fieldErrors: [],
        planLimit: { code: 'storage-limit-reached', limitType: 'storage', limit },
      })!.replace(/\s/g, ' ');
    expect(storage(1.5 * 1024 ** 3)).toBe(
      'Your plan includes 1,5 GB of files. Delete files or upgrade.',
    );
    expect(
      planLimitText(german, {
        kind: 'forbidden',
        messageKey: 'error.forbidden',
        fieldErrors: [],
        planLimit: { code: 'plan-limit-reached', limitType: 'assets', limit: 2500 },
      }),
    ).toBe('Your plan allows 2.500 active assets. Retire assets or upgrade.');
  });

  it('prices: no ".00" on whole rupees, Indian grouping, paise only when there are some', () => {
    expect(formatPrice(349900, 'INR')).toBe('₹3,499');
    expect(formatPrice(10999000, 'INR')).toBe('₹1,09,990');
    expect(formatPrice(349950, 'INR')).toBe('₹3,499.50');
    expect(formatPrice(100, 'INR')).toBe('₹1');
  });
});

describe('plan in the app shell', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('the mock organisation (Pro, like the demo data, well under its limit): no banner', async () => {
    seedSession();
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    await waitFor(() => expect(screen.getByText('page content')).toBeVisible());
    expect(screen.queryByTestId('plan-banner')).not.toBeInTheDocument();
  });

  it('a Free plan near its limit shows the 90 % banner with a link for an Administrator', async () => {
    setMockPlan({ key: 'free', assetsInUse: 232 });
    seedSession();
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    const banner = await screen.findByTestId('plan-banner');
    expect(banner).toHaveTextContent(/You are using \d+ of \d+ active assets on the Free plan\./);
    expect(within(banner).getByRole('link', { name: 'See your plan' })).toHaveAttribute(
      'href',
      '/settings/plan',
    );
  });

  it('a viewer sees the banner without the link', async () => {
    setMockPlan({ key: 'free', assetsInUse: 250 });
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    const banner = await screen.findByTestId('plan-banner');
    expect(banner).toHaveTextContent(
      /Your plan allows \d+ active assets\. Retire assets or upgrade\./,
    );
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument();
  });

  it('over the plan storage since a day: the banner says since when, links to Data export and Plan and billing', async () => {
    setMockPlan({ key: 'free', storageInUse: 9.4 * 1024 ** 3, storageOverSince: '2026-11-20' });
    seedSession();
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    const banner = await screen.findByTestId('plan-banner');
    expect(banner).toHaveAttribute('data-warning', 'storage_over_limit');
    expect(banner).toHaveTextContent(
      `Over your plan's file storage since ${formatDate('2026-11-20T06:00:00.000Z')}: 9.4 GB of the 1 GB the Free plan includes.`,
    );
    expect(banner).toHaveTextContent('Nothing is deleted, but new files cannot be uploaded.');
    expect(within(banner).getByRole('link', { name: 'Data export' })).toHaveAttribute(
      'href',
      '/settings/data-export',
    );
    expect(within(banner).getByRole('link', { name: 'Plan and billing' })).toHaveAttribute(
      'href',
      '/settings/plan',
    );
  });

  it('a viewer sees the overage banner without the links', async () => {
    setMockPlan({ key: 'free', storageInUse: 9.4 * 1024 ** 3, storageOverSince: '2026-11-20' });
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    const banner = await screen.findByTestId('plan-banner');
    expect(banner).toHaveAttribute('data-warning', 'storage_over_limit');
    expect(within(banner).queryByRole('link')).not.toBeInTheDocument();
  });

  it('a module the plan leaves out disappears from the navigation', async () => {
    server.use(
      http.get('/v1/plan', () =>
        HttpResponse.json({ ...planView(), modules: { ...planView().modules, stocktake: false } }),
      ),
    );
    seedSession();
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
    const nav = screen.getAllByRole('navigation', { name: 'Primary' })[0]!;
    await waitFor(() =>
      expect(within(nav).queryByRole('link', { name: 'Stocktakes' })).not.toBeInTheDocument(),
    );
    expect(within(nav).getByRole('link', { name: 'Repairs' })).toBeVisible();
  });
});
