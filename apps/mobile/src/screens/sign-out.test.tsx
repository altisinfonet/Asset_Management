import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { wrap } from '@/test/routed';
import { MeScreen } from './MeScreen';
import { WorkspaceInactiveScreen } from './WorkspaceInactiveScreen';

/** Signing out deletes what waits in the retry queue, so the phone asks first while something waits. */
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
afterEach(() => alert.mockClear());

const buttons = () => alert.mock.calls[0]![2] as AlertButton[];

const screens = {
  Me: {
    testID: 'sign-out',
    render: (onSignOut: () => Promise<void>, queued?: number) =>
      wrap(<MeScreen me={null} onSignOut={onSignOut} {...(queued ? { queued } : {})} />),
  },
  'This workspace is not active': {
    testID: 'inactive-sign-out',
    render: (onSignOut: () => Promise<void>, queued?: number) =>
      wrap(<WorkspaceInactiveScreen onSignOut={onSignOut} {...(queued ? { queued } : {})} />),
  },
};

describe.each(Object.entries(screens))('Sign out on %s', (_name, { testID, render }) => {
  it('signs out at once when nothing waits to be sent', async () => {
    const onSignOut = jest.fn(async () => undefined);
    await render(onSignOut);
    await act(async () => {
      await fireEvent.press(screen.getByTestId(testID));
    });
    expect(alert).not.toHaveBeenCalled();
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('asks first, with the number of actions, and Cancel keeps the sign-in', async () => {
    const onSignOut = jest.fn(async () => undefined);
    await render(onSignOut, 3);
    await fireEvent.press(screen.getByTestId(testID));
    expect(onSignOut).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]![0]).toBe('Sign out?');
    expect(alert.mock.calls[0]![1]).toBe(
      '3 actions are not yet sent. Signing out will delete them from this phone.',
    );
    expect(buttons().map((b) => [b.text, b.style])).toEqual([
      ['Cancel', 'cancel'],
      ['Sign out anyway', 'destructive'],
    ]);
    expect(buttons()[0]!.onPress).toBeUndefined();
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('Sign out anyway signs out', async () => {
    const onSignOut = jest.fn(async () => undefined);
    await render(onSignOut, 1);
    await fireEvent.press(screen.getByTestId(testID));
    expect(alert.mock.calls[0]![1]).toBe(
      '1 action is not yet sent. Signing out will delete it from this phone.',
    );
    await act(async () => buttons()[1]!.onPress!());
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
