import { tokens } from '@assettracker/ui-tokens';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useState } from 'react';
import * as ReactNative from 'react-native';
import { forgetSummaries, formatCount, trendPath } from '@/lib/home-summary';
import type { Me } from '@/lib/session';
import { json, routedApi, wrap } from '@/test/routed';
import { type AccentName, themeFor, ThemeProvider, type ThemePreference } from '@/ui/theme';
import { HomeScreen } from './HomeScreen';
import { LoanersScreen } from './LoanersScreen';
import { MeScreen } from './MeScreen';

/** 0.3.6 (ED-55): Home's counts and trend, Me's Appearance, the accent presets. */
const me = (permissions: string[]): Me =>
  ({
    user: { display_name: 'Sam Tech', email: 'sam@acme.example', mfa_enabled: false },
    tenant: { id: 't1', name: 'Acme School', base_currency: 'USD', branding: {} },
    permissions,
    auth: { method: 'mobile' },
    mfa_enrolment_required: false,
    session: null,
    location_scope: { locations: [{ id: 'l', path: 'Library' }] },
  }) as unknown as Me;

const SUMMARY = {
  as_of: '2026-12-02T10:00:00Z',
  total: 1248,
  available: 842,
  on_loan: 213,
  overdue: 17,
  in_repair: 9,
  trend: {
    interval: 'week',
    points: Array.from({ length: 12 }, (_, i) => ({
      end: `2026-09-${String(i + 1).padStart(2, '0')}`,
      total: 1100 + i * 13,
    })),
  },
};

function server({ down = false } = {}) {
  return routedApi((call) => {
    if (down) throw new TypeError('Network request failed');
    if (call.path === '/v1/assets/summary') return json(200, SUMMARY);
    if (call.path === '/v1/assets')
      return json(200, { data: [], page: { next_cursor: null, has_more: false } });
    return null;
  });
}

describe('Home: the counts and the trend line', () => {
  beforeEach(() => forgetSummaries());

  it('shows the total, the four counts and the 12-week line of GET /v1/assets/summary', async () => {
    const s = server();
    await wrap(<HomeScreen me={me(['asset:read'])} api={s.api} onScan={jest.fn()} />);
    expect(await screen.findByText('1,248')).toBeTruthy();
    expect(screen.getByText('Assets in your scope')).toBeTruthy();
    expect(screen.getByText('Scoped to: Library')).toBeTruthy();
    expect(screen.getByLabelText('Available: 842')).toBeTruthy();
    expect(screen.getByLabelText('On loan: 213')).toBeTruthy();
    expect(screen.getByLabelText('Overdue: 17')).toBeTruthy();
    expect(screen.getByLabelText('In repair: 9')).toBeTruthy();
    expect(screen.getByLabelText('Last 12 weeks: from 1,100 to 1,243')).toBeTruthy();
    expect(s.calls.some((c) => c.path === '/v1/assets/summary')).toBe(true);
  });

  it('offline: the last known counts, marked as such; dashes before the first answer', async () => {
    const up = server();
    const first = await wrap(
      <HomeScreen me={me(['asset:read'])} api={up.api} onScan={jest.fn()} />,
    );
    await screen.findByText('1,248');
    await first.unmount();

    const down = server({ down: true });
    const second = await wrap(
      <HomeScreen me={me(['asset:read'])} api={down.api} onScan={jest.fn()} />,
    );
    expect(await screen.findByTestId('home-total-stale')).toBeTruthy();
    expect(screen.getByText('1,248')).toBeTruthy();
    await second.unmount();

    forgetSummaries();
    await wrap(<HomeScreen me={me(['asset:read'])} api={null} onScan={jest.fn()} />);
    expect(await screen.findByTestId('home-total-unavailable')).toBeTruthy();
    expect(screen.getByLabelText('Available: not known')).toBeTruthy();
    expect(screen.getAllByText('–').length).toBeGreaterThanOrEqual(5);
  });

  it('a role without asset:read sees no counts and the server is not asked', async () => {
    const s = server();
    await wrap(<HomeScreen me={me(['user:read'])} api={s.api} onScan={jest.fn()} />);
    expect(screen.queryByTestId('home-total')).toBeNull();
    expect(s.calls).toHaveLength(0);
  });

  it('the queue button says how many actions wait and opens the queue', async () => {
    const onView = jest.fn();
    await wrap(
      <HomeScreen
        me={me(['asset:read'])}
        api={null}
        onScan={jest.fn()}
        outbox={{
          snapshot: { entries: [{}, {}] as never, draining: false, progress: {}, lastSent: [] },
          drain: jest.fn(async () => undefined),
        }}
        onViewQueue={onView}
      />,
    );
    await fireEvent.press(screen.getByRole('button', { name: '2 actions waiting to send' }));
    expect(onView).toHaveBeenCalled();
  });

  it('formats counts and draws the line oldest left, highest top', () => {
    expect(formatCount(1248)).toBe('1,248');
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(formatCount(7)).toBe('7');
    expect(trendPath([0, 10], 100, 50)).toBe('0.0,46.0 100.0,4.0');
    expect(trendPath([5, 5, 5], 100, 50)).toBe('0.0,25.0 50.0,25.0 100.0,25.0');
    expect(trendPath([], 100, 50)).toBe('');
  });
});

describe('Me: Appearance (System / Light / Dark and the accent colour)', () => {
  afterEach(() => jest.restoreAllMocks());

  function App() {
    const [preference, setPreference] = useState<ThemePreference>('system');
    const [accent, setAccent] = useState<AccentName>('violet-pink');
    return (
      <ThemeProvider
        preference={preference}
        setPreference={setPreference}
        accent={accent}
        setAccent={setAccent}
      >
        <MeScreen
          me={me(['asset:read'])}
          server={null}
          onSignOut={jest.fn()}
          onChangeServer={jest.fn()}
        />
      </ThemeProvider>
    );
  }

  it('System is chosen at first; Dark and an accent apply at once and say their state', async () => {
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('light');
    await wrap(<App />);
    expect(screen.getByRole('radio', { name: 'System' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    expect(screen.getByRole('radio', { name: 'Dark' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    const screenView = screen.getByTestId('me-screen');
    expect(ReactNative.StyleSheet.flatten(screenView.props.style).backgroundColor).toBe(
      tokens.mobile.color.dark.bg,
    );
    await fireEvent.press(screen.getByRole('radio', { name: 'Teal' }));
    expect(screen.getByRole('radio', { name: 'Teal' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    // The primary accent (the Role pill) is the teal preset's now.
    expect(screen.getByText('Viewer')).toHaveStyle({
      color: tokens.mobile.accents.teal.dark.accent.text,
    });
    for (const name of ['Violet-pink', 'Teal', 'Blue', 'Orange', 'Green']) {
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    }
  });

  it('outside a provider (no stored choice to change) the Appearance card is not shown', async () => {
    await wrap(
      <MeScreen
        me={me(['asset:read'])}
        server={null}
        onSignOut={jest.fn()}
        onChangeServer={jest.fn()}
      />,
    );
    expect(screen.queryByText('Appearance')).toBeNull();
  });
});

describe('the accent presets', () => {
  it('change the gradient and the accent only, never a status colour', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const base = themeFor(scheme);
      for (const accent of ['teal', 'blue', 'orange', 'green'] as const) {
        const t = themeFor(scheme, false, accent);
        const preset = tokens.mobile.accents[accent][scheme];
        expect(t.gradient.brand).toEqual([preset.brand.start, preset.brand.end]);
        expect(t.colors.primary.solid).toBe(preset.accent.solid);
        for (const tone of ['success', 'violet', 'info', 'warning', 'danger', 'neutral'] as const) {
          expect(t.colors[tone]).toEqual(base.colors[tone]);
        }
        expect(t.colors.bg).toBe(base.colors.bg);
      }
    }
  });
});

describe('Loaner pools as a tab', () => {
  it('has no Back link without onBack; the gauges keep Available / On loan / Overdue', async () => {
    const s = routedApi((call) =>
      call.path === '/v1/loaner-pools'
        ? json(200, {
            data: [
              {
                id: 'p1',
                name: 'Library Chromebooks',
                is_active: true,
                member_count: 19,
                available_count: 9,
                checked_out_count: 7,
                overdue_count: 3,
                due_today_count: 0,
                effective_default_loan_days: 3,
              },
            ],
            page: { next_cursor: null, has_more: false },
          })
        : null,
    );
    await wrap(<LoanersScreen api={s.api} onOpenPool={jest.fn()} onBulkReturn={jest.fn()} />);
    const card = await screen.findByTestId('pool-p1');
    expect(card).toHaveTextContent(/19 devices/);
    expect(screen.getByTestId('pool-p1-available')).toHaveTextContent('Available 9');
    expect(screen.getByTestId('pool-p1-overdue')).toHaveTextContent('Overdue 3');
    expect(screen.queryByTestId('loaners-back')).toBeNull();
    await waitFor(() => expect(screen.getByText('Quick loans and returns')).toBeTruthy());
  });
});
