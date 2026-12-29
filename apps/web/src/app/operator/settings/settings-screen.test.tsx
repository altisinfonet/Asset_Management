import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_OPERATOR } from '@/mocks/fixtures';
import { mutateOperator, operatorState, resetOperatorState } from '@/mocks/operator-state';
import { server } from '@/mocks/server';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { SettingsScreen } from './settings-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** Not a real password: made up for each run. */
const secret = () => `${crypto.randomUUID()}-abcd`;

async function open(tab?: 'Branding' | 'General' | 'Storage') {
  const user = userEvent.setup();
  const view = renderApp(
    <OperatorSessionProvider>
      <SettingsScreen />
    </OperatorSessionProvider>,
  );
  if (tab) await user.click(await screen.findByRole('tab', { name: tab }));
  return { user, ...view };
}

type User = ReturnType<typeof userEvent.setup>;
async function confirm(user: User, button: string, code: string = MOCK_OPERATOR.code) {
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText('Authenticator code'), code);
  await user.click(within(dialog).getByRole('button', { name: button }));
  return dialog;
}
const dialogGone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const lastAudit = () => operatorState().audit[0];

describe('Operator console: Settings (ED-101)', () => {
  beforeEach(() => {
    resetMockState();
    resetOperatorState();
    resetRouter();
    mutateOperator((state) => {
      state.session = { id: 'op-sess', csrf: 'op-csrf', createdAt: new Date().toISOString() };
    });
    setOperatorCsrfToken('op-csrf');
  });

  describe('Email', () => {
    async function fill(user: User, host: string, password: string) {
      await user.type(await screen.findByLabelText('Server (SMTP host)'), host);
      await user.type(screen.getByLabelText(/^User name/), 'mailer');
      await user.type(screen.getByLabelText(/^Password/), password);
      await user.type(screen.getByLabelText('Sender name'), 'Acme');
      await user.type(screen.getByLabelText('Sender address'), 'assets@acme.example');
      await user.click(screen.getByRole('button', { name: 'Save account' }));
    }

    it('saves, tests and switches on an account, then goes back to the server', async () => {
      const { user, container } = await open();
      expect(await screen.findByText("The server's own mail settings")).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Switch on' })).toBeNull();
      const password = secret();
      await fill(user, 'smtp.acme.example', password);
      await confirm(user, 'Save account');
      expect(await screen.findByText('Saved, not tested yet')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
      expect(screen.getByText('Stored, ends in abcd. Leave it empty to keep it.')).toBeVisible();
      expect(screen.getByLabelText(/^Password/)).toHaveValue('');

      await user.click(screen.getByRole('button', { name: 'Send a test email' }));
      expect(await screen.findByText(/^Test passed/)).toBeVisible();
      await expectNoA11yViolations(container);

      // an unsaved change locks both buttons again
      await user.type(screen.getByLabelText('Sender name'), '!');
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send a test email' })).toBeDisabled();
      await user.type(screen.getByLabelText('Sender name'), '{Backspace}');

      await user.click(screen.getByRole('button', { name: 'Switch on' }));
      const dialog = await confirm(user, 'Switch on', '000000');
      expect(await within(dialog).findByText(/That code is not right/)).toBeVisible();
      await confirm(user, 'Switch on');
      expect(
        await screen.findByText(/through smtp\.acme\.example:587, sent as Acme/),
      ).toBeVisible();
      expect(lastAudit()).toMatchObject({ action: 'operator.settings.email_switched_on' });

      await user.click(screen.getByRole('button', { name: "Use the server's settings" }));
      await confirm(user, "Use the server's settings");
      expect(await screen.findByText("The server's own mail settings")).toBeVisible();
      expect(screen.getByText('Saved, not tested yet')).toBeVisible();
      expect(JSON.stringify(operatorState().audit)).not.toContain(password);
    });

    it('shows why a test failed, and does not allow switching on', async () => {
      const { user } = await open();
      await fill(user, 'fail.example.com', secret());
      await confirm(user, 'Save account');
      await user.click(await screen.findByRole('button', { name: 'Send a test email' }));
      expect(await screen.findByText(/^Test failed/)).toBeVisible();
      expect(
        screen.getAllByText(/did not accept the user name or the password/).length,
      ).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
    });

    it('marks what is missing, and what the server refuses', async () => {
      const { user } = await open();
      await user.type(await screen.findByLabelText('Server (SMTP host)'), 'https://smtp.example');
      await user.click(screen.getByRole('button', { name: 'Save account' }));
      expect(await screen.findByText(/without https/)).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();

      await user.clear(screen.getByLabelText('Server (SMTP host)'));
      await fill(user, '10.0.0.5', secret());
      await confirm(user, 'Save account');
      await dialogGone();
      expect(await screen.findByText(/on a private or reserved network/)).toBeVisible();
    });

    it('offers to load again when somebody else changed the settings', async () => {
      const { user } = await open();
      await fill(user, 'smtp.acme.example', secret());
      server.use(
        http.put('/v1/operator/settings/email', () =>
          HttpResponse.json({ code: 'precondition-failed', status: 412 }, { status: 412 }),
        ),
      );
      const dialog = await confirm(user, 'Save account');
      expect(await within(dialog).findByText(/Somebody changed these settings/)).toBeVisible();
      await user.click(within(dialog).getByRole('button', { name: 'Load again' }));
      await dialogGone();
      expect(await screen.findByLabelText('Server (SMTP host)')).toHaveValue('');
    });
  });

  describe('Branding', () => {
    const png = (name: string) => new File([new Uint8Array(40)], name, { type: 'image/png' });

    it('previews a chosen image on light and dark, saves it, and goes back to the default', async () => {
      URL.createObjectURL = vi.fn(() => 'blob:preview');
      URL.revokeObjectURL = vi.fn();
      const { user, container } = await open('Branding');
      expect(await screen.findAllByText('The default is in use.')).toHaveLength(2);
      await user.upload(screen.getByTestId('branding-logo-file'), png('acme.png'));
      const previews = await screen.findAllByRole('img', { name: 'Preview: Logo' });
      expect(previews.map((p) => p.getAttribute('src'))).toEqual(['blob:preview', 'blob:preview']);
      expect(screen.getByText('Not saved yet: acme.png')).toBeVisible();
      await expectNoA11yViolations(container);

      await user.click(screen.getByRole('button', { name: 'Use this image' }));
      await confirm(user, 'Use this image');
      await waitFor(() =>
        expect(screen.getAllByRole('img', { name: 'Preview: Logo' })[0]).toHaveAttribute(
          'src',
          expect.stringMatching(/^\/v1\/public\/images\/[0-9a-f]{64}\.png$/),
        ),
      );
      expect(lastAudit()).toMatchObject({ detail: { changed: ['logo'] } });

      await user.click(screen.getByRole('button', { name: 'Use the default: Logo' }));
      await confirm(user, 'Use the default');
      expect(await screen.findAllByText('The default is in use.')).toHaveLength(2);
    });

    it('refuses other files before anything is sent', async () => {
      const { container } = await open('Branding');
      const user = userEvent.setup({ applyAccept: false });
      const input = await screen.findByTestId('branding-favicon-file');
      await user.upload(input, new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }));
      expect(await screen.findByText('Choose a PNG, JPEG or WebP image.')).toBeVisible();
      const big = new File([new Uint8Array(701 * 1024)], 'big.png', { type: 'image/png' });
      await user.upload(input, big);
      expect(await screen.findByText(/larger than 700 KB/)).toBeVisible();
      expect(container.querySelector('img')).toBeNull();
    });
  });

  describe('General', () => {
    it('says what switching sign-up off does, and saves the whole tab', async () => {
      const { user, container } = await open('General');
      await user.type(await screen.findByLabelText(/^Support address/), 'help@acme.example');
      await user.click(screen.getByRole('combobox', { name: /can sign up on their own/ }));
      await user.click(await screen.findByRole('option', { name: 'Off' }));
      expect(screen.getByText(/only you can create organisations/)).toBeVisible();
      await user.type(screen.getAllByLabelText(/^Client ID/)[0]!, 'google-client-id');
      await expectNoA11yViolations(container);

      await user.click(screen.getByRole('button', { name: 'Save settings' }));
      expect(await screen.findByText(/^Enter the client secret/)).toBeVisible();
      await user.type(screen.getAllByLabelText(/^Client secret/)[0]!, secret());
      await user.click(screen.getByRole('button', { name: 'Save settings' }));
      await confirm(user, 'Save settings');
      await dialogGone();
      expect(await screen.findByText(/^Last change/)).toBeVisible();
      expect(screen.getByLabelText(/^Support address/)).toHaveValue('help@acme.example');
      expect(screen.getByText('Stored, ends in abcd. Leave it empty to keep it.')).toBeVisible();
      expect(lastAudit()).toMatchObject({
        action: 'operator.settings.general_updated',
        detail: { changed: ['support_email', 'signup', 'google'] },
      });
    });

    it('checks the company details', async () => {
      const { user } = await open('General');
      await user.click(await screen.findByLabelText('Set the company details here'));
      await user.clear(screen.getByLabelText('Legal name'));
      await user.type(screen.getByLabelText(/^GSTIN/), '27ABC');
      await user.type(screen.getByLabelText(/^CIN/), 'U123');
      await user.click(screen.getByRole('button', { name: 'Save settings' }));
      expect(await screen.findByText('Fill in this field.')).toBeVisible();
      expect(screen.getByText(/^Not a valid GSTIN/)).toBeVisible();
      expect(screen.getByText(/^Not a valid CIN/)).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('Storage (ED-102)', () => {
    // a page without a security policy, as on a development server: nothing to wait for
    beforeEach(() => server.use(http.head('*', () => new HttpResponse(null))));

    /** Pastes the value, as people do with keys (and much faster than typing it on a busy machine). */
    async function enter(user: User, field: string, value: string) {
      await user.click(await screen.findByLabelText(field));
      await user.paste(value);
    }
    async function save(user: User, bucket: string, key: string) {
      await enter(user, 'Bucket', bucket);
      await enter(user, 'Access key ID', 'an-access-key');
      await enter(user, 'Secret key', key);
      await user.click(screen.getByRole('button', { name: 'Save account' }));
      await confirm(user, 'Save account');
      await dialogGone();
    }
    async function choose(user: User, field: string, option: string) {
      await user.click(screen.getByRole('combobox', { name: field }));
      await user.click(await screen.findByRole('option', { name: option }));
    }
    const step = (name: 'server' | 'browser' | 'files') =>
      within(screen.getByTestId(`storage-step-${name}`));

    it('saves, tests in three steps and switches on, then goes back to the server', async () => {
      const { user, container } = await open('Storage');
      expect(await screen.findByText("The server's own storage")).toBeVisible();
      expect(screen.getByText(/in the bucket axemtra-files at Cloudflare R2/)).toBeVisible();
      await choose(user, 'Provider', 'Amazon S3');
      expect(screen.getByRole('combobox', { name: 'Region' })).toHaveTextContent('Mumbai');
      const key = secret();
      await save(user, 'acme-files', key);

      expect(screen.getByLabelText('Secret key')).toHaveValue('');
      expect(screen.getByText('Stored, ends in abcd. Leave it empty to keep it.')).toBeVisible();
      expect(screen.getByText(/A developer must copy customers' files/)).toBeVisible();
      expect(screen.getByText(/With this change Amazon processes/)).toBeVisible();
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
      expect(step('server').getByText('Not tested yet')).toBeVisible();

      await user.click(screen.getByRole('button', { name: 'Test the account' }));
      expect(await screen.findByText(/^This test counts until/)).toBeVisible();
      for (const name of ['server', 'browser', 'files'] as const)
        expect(step(name).getByText('Passed')).toBeVisible();
      expect(step('files').getByText('200 files checked, none is missing.')).toBeVisible();
      await expectNoA11yViolations(container);

      // an unsaved change locks both buttons
      await user.type(screen.getByLabelText('Bucket'), 'x');
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Test the account' })).toBeDisabled();
      await user.type(screen.getByLabelText('Bucket'), '{Backspace}');

      await user.click(screen.getByRole('button', { name: 'Switch on' }));
      await confirm(user, 'Switch on');
      expect(await screen.findByText(/in the bucket acme-files at Amazon S3/)).toBeVisible();
      expect(lastAudit()).toMatchObject({
        action: 'operator.settings.storage_switched_on',
        detail: { provider: 's3', bucket: 'acme-files' },
      });
      // the same bucket: nothing to copy, nobody new
      expect(screen.queryByText(/A developer must copy/)).toBeNull();
      expect(screen.queryByText(/processes your customers/)).toBeNull();

      await user.click(screen.getByRole('button', { name: "Use the server's storage" }));
      await confirm(user, "Use the server's storage");
      expect(await screen.findByText("The server's own storage")).toBeVisible();
      expect(JSON.stringify(operatorState().audit)).not.toContain(key);
    });

    it.each([
      ['wrong-key', 'server', /did not accept the access key ID/],
      ['no-cors-files', 'browser', /could not upload a file. The CORS rule/],
      ['missing-files', 'files', /^12 of 200 checked files are missing in the new storage/],
    ] as const)('the bucket %s: says why step "%s" failed', async (bucket, name, text) => {
      const { user } = await open('Storage');
      await enter(user, 'Account ID', 'ab'.repeat(16));
      await save(user, bucket, secret());
      await user.click(screen.getByRole('button', { name: 'Test the account' }));
      expect(await step(name).findByText(text)).toBeVisible();
      expect(step(name).getByText('Failed')).toBeVisible();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Test the account' })).toBeEnabled(),
      );
      expect(screen.getByRole('button', { name: 'Switch on' })).toBeDisabled();
    });

    it('marks what is missing or wrong, and asks the key again when anything changes', async () => {
      const { user } = await open('Storage');
      await enter(user, 'Bucket', 'Acme.Files');
      await enter(user, 'Account ID', 'https://acme.example');
      await user.click(screen.getByRole('button', { name: 'Save account' }));
      expect(await screen.findByText(/^Enter 3 to 63 small letters/)).toBeVisible();
      expect(screen.getByText(/^Enter the 32 characters of the account ID/)).toBeVisible();
      expect(screen.getByText(/^Enter the access key ID/)).toBeVisible();
      expect(screen.getByText(/^Enter the secret key, without spaces/)).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();

      await user.clear(screen.getByLabelText('Bucket'));
      await user.clear(screen.getByLabelText('Account ID'));
      await enter(user, 'Account ID', 'ab'.repeat(16));
      await save(user, 'acme-files', secret());
      await choose(user, 'Where the data is kept', 'European Union');
      await user.click(screen.getByRole('button', { name: 'Save account' }));
      expect(await screen.findByText(/asked again when anything else changes/)).toBeVisible();
    });

    it('only shows the storage of a server that keeps files on its own disk', async () => {
      const settings = {
        source: 'server',
        read_only: true,
        in_force: null,
        key_readable: true,
        server: { provider: 'local', bucket: null, address: null },
        draft: null,
        can_switch_on: false,
        test_valid_until: null,
        browser_test: null,
        cors_rule: '[]',
        updated_at: null,
        updated_by: null,
      };
      server.use(http.get('/v1/operator/settings/storage', () => HttpResponse.json(settings)));
      await open('Storage');
      expect(await screen.findByText(/on its own disk/)).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Save account' })).toBeNull();
      expect(screen.queryByLabelText('Bucket')).toBeNull();
    });
  });
});
