import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { configuredSiteUrl } from '@/lib/config';
import { sendSupportRequest } from '@/lib/support-api';
import { json, routedApi, wrap } from '@/test/routed';
import { HelpScreen, sendFailure } from './HelpScreen';
import { MeScreen } from './MeScreen';

jest.mock('@/lib/session', () => ({
  useSession: () => ({ server: { url: 'https://assets.example.test' } }),
}));
jest.mock('@/lib/outbox-context', () => ({
  useOutbox: () => ({ snapshot: { entries: [] }, drain: jest.fn() }),
}));

/** M6-TOPS-06 (ED-83): Help and support on the phone. */
const SENT = {
  id: '0193c1a0-0000-7000-8000-000000000001',
  reference: 'SR-0H2K9TQZ',
  category: 'problem',
  reply_to: 'tess@example.org',
  created_at: '2026-12-11T10:00:00.000Z',
};
const LONG = 'Labels print blank on our label printer since this morning.';

async function renderHelp(route: Parameters<typeof routedApi>[0], openLink = jest.fn()) {
  const fake = routedApi(route);
  const onBack = jest.fn();
  await wrap(
    <HelpScreen
      email="tess@example.org"
      onSend={(input) => sendSupportRequest(fake.api, input)}
      onBack={onBack}
      openLink={openLink}
    />,
  );
  return { fake, onBack, openLink };
}

describe('Help and support', () => {
  it('shows the support address (tap to write an email), the reply-to and the look-in text', async () => {
    const { openLink } = await renderHelp(() => null);
    expect(screen.getByText(SUPPORT_EMAIL)).toBeTruthy();
    // the guides on the public website open in the browser (the Cloud website unless EXPO_PUBLIC_SITE_URL is set)
    expect(screen.getByText('Guides')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('help-guides'));
    expect(openLink).toHaveBeenCalledWith(`${configuredSiteUrl()}/help/`);
    await fireEvent.press(screen.getByTestId('help-email'));
    expect(openLink).toHaveBeenCalledWith(`mailto:${SUPPORT_EMAIL}`);
    expect(screen.getByTestId('help-reply-to')).toHaveTextContent('tess@example.org');
    expect(screen.getByText('If we need to look into your data')).toBeTruthy();
    expect(screen.getByText(/Settings > Support access/)).toBeTruthy();
    expect(screen.getByText(/The phone app has no support mode/)).toBeTruthy();
  });

  it("shows the operator's own support address (ED-101), also in the words of a failure", async () => {
    const openLink = jest.fn();
    await wrap(
      <HelpScreen
        email={null}
        supportEmail="help@acme.example"
        onSend={jest.fn()}
        onBack={jest.fn()}
        openLink={openLink}
      />,
    );
    expect(screen.queryByText(SUPPORT_EMAIL)).toBeNull();
    await fireEvent.press(screen.getByTestId('help-email'));
    expect(openLink).toHaveBeenCalledWith('mailto:help@acme.example');
    expect(sendFailure(new Error('boom'), 'help@acme.example')).toContain('help@acme.example');
  });

  it('refuses a short message without calling the API', async () => {
    const { fake } = await renderHelp(() => json(201, SENT));
    await fireEvent.press(screen.getByTestId('help-send'));
    expect(await screen.findByText('Write your message.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('help-message'), 'too short');
    await fireEvent.press(screen.getByTestId('help-send'));
    expect(await screen.findByText(/at least 10 characters/)).toBeTruthy();
    expect(fake.posts()).toHaveLength(0);
  });

  it('sends the subject, the message and the app version, then shows the reference', async () => {
    const { fake } = await renderHelp((c) =>
      c.method === 'POST' && c.path === '/v1/support/requests' ? json(201, SENT) : null,
    );
    await fireEvent.press(screen.getByTestId('help-category-problem'));
    await fireEvent.changeText(screen.getByTestId('help-message'), `  ${LONG}  `);
    await fireEvent.press(screen.getByTestId('help-send'));
    expect(await screen.findByTestId('help-sent')).toBeTruthy();
    expect(screen.getByText('Sent: SR-0H2K9TQZ')).toBeTruthy();
    expect(screen.getByText(/We reply by email to tess@example.org/)).toBeTruthy();
    const [post] = fake.posts();
    expect(post!.body).toEqual({
      category: 'problem',
      message: LONG,
      app_version: expect.any(String),
    });
    expect(post!.headers.get('idempotency-key')).toBeTruthy();
    // the message is cleared for the next one
    expect(screen.getByTestId('help-message').props.value).toBe('');
  });

  it('says so kindly after too many messages in an hour (429)', async () => {
    await renderHelp(() =>
      json(429, { code: 'too-many-requests', detail: 'Too many.' }, { 'retry-after': '1800' }),
    );
    await fireEvent.changeText(screen.getByTestId('help-message'), LONG);
    await fireEvent.press(screen.getByTestId('help-send'));
    await waitFor(() =>
      expect(screen.getByTestId('help-failed')).toHaveTextContent(
        /sent several messages in the last hour/,
      ),
    );
    expect(screen.queryByTestId('help-sent')).toBeNull();
  });

  it('has a Back link', async () => {
    const { onBack } = await renderHelp(() => null);
    await fireEvent.press(screen.getByTestId('help-back'));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('Me > Help and support', () => {
  it('opens the in-app screen when the app wires it', async () => {
    const onOpenHelp = jest.fn();
    const open = jest.fn();
    await wrap(
      <MeScreen
        me={null}
        onSignOut={jest.fn()}
        links={{
          storeIos: null,
          storeAndroid: null,
          privacy: null,
          support: 'https://example.org/support',
          deleteAccount: null,
        }}
        openLink={open}
        onOpenHelp={onOpenHelp}
      />,
    );
    expect(screen.getByText('Contact the Axemtra team')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('about-support'));
    expect(onOpenHelp).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });
});
