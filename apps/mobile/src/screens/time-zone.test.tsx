import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { wrap } from '@/test/routed';
import { MeScreen } from './MeScreen';
import { matchZones, timeZoneSummary } from './TimeZoneSheet';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

const me = (timezone: string | null) =>
  ({
    user: { display_name: 'Tess Tech', email: 'tess@example.org', mfa_enabled: false, timezone },
    tenant: { name: 'Acme', time_zone: 'Asia/Kolkata' },
    effective_time_zone: timezone ?? 'Asia/Kolkata',
    permissions: ['asset:read'],
  }) as never;

function renderMe(timezone: string | null, onSetTimeZone = jest.fn(async () => undefined)) {
  return wrap(
    <MeScreen
      me={me(timezone)}
      onSignOut={jest.fn()}
      onSetTimeZone={onSetTimeZone}
      links={{
        storeIos: null,
        storeAndroid: null,
        privacy: null,
        support: null,
        deleteAccount: null,
      }}
    />,
  );
}

/** ED-84: Time zone on Me. */
describe('Me > Time zone', () => {
  it('finds zones by name or offset, labelled with the offset', () => {
    const at = new Date('2026-01-15T12:00:00Z');
    expect(matchZones('kolkata', at)).toEqual([
      { zone: 'Asia/Kolkata', label: '(UTC+05:30) Asia/Kolkata' },
    ]);
    expect(matchZones('new york', at)[0]?.label).toBe('(UTC-05:00) America/New_York');
    expect(matchZones('+05:30', at).map((m) => m.zone)).toContain('Asia/Kolkata');
    expect(matchZones('nowhere at all', at)).toEqual([]);
    expect(timeZoneSummary(null, 'Asia/Kolkata')).toBe('Same as the organisation (Asia/Kolkata)');
  });

  it('shows "Same as the organisation" and saves a chosen zone', async () => {
    const save = jest.fn(async () => undefined);
    await renderMe(null, save);
    expect(screen.getByText('Same as the organisation (Asia/Kolkata)')).toBeTruthy();
    fireEvent.press(screen.getByTestId('me-time-zone'));
    fireEvent.changeText(await screen.findByTestId('tz-search'), 'New York');
    fireEvent.press(await screen.findByTestId('tz-option-America/New_York'));
    await waitFor(() => expect(save).toHaveBeenCalledWith('America/New_York'));
  });

  it('"Same as the organisation" sends null', async () => {
    const save = jest.fn(async () => undefined);
    await renderMe('Europe/London', save);
    expect(screen.getByText(/\) Europe\/London$/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('me-time-zone'));
    const same = await screen.findByTestId('tz-option-organisation');
    expect(same.props.accessibilityState).toMatchObject({ checked: false });
    fireEvent.press(same);
    await waitFor(() => expect(save).toHaveBeenCalledWith(null));
  });

  it('a failed save stays open with the reason', async () => {
    const save = jest.fn(async () => {
      throw new Error('No connection to the server. Changing the time zone needs a connection.');
    });
    await renderMe(null, save);
    fireEvent.press(screen.getByTestId('me-time-zone'));
    fireEvent.changeText(await screen.findByTestId('tz-search'), 'london');
    fireEvent.press(await screen.findByTestId('tz-option-Europe/London'));
    expect(await screen.findByText(/Changing the time zone needs a connection/)).toBeTruthy();
  });
});
