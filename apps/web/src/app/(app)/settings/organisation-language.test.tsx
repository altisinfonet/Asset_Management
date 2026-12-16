import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi } from '@/lib/auth/auth-api';
import { organisationSettingsApi } from '@/lib/onboarding/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe("Settings > Organisation: the organisation's language and regional format (ED-87)", () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('an Administrator chooses the regional format; the language list offers what is switched on', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<SettingsSectionScreen section="organisation" />);
    const language = await screen.findByRole('combobox', { name: /^Default language/ });
    expect(language).toHaveTextContent('English');
    const format = screen.getByRole('combobox', { name: /^Default date and number format/ });
    await waitFor(() => expect(format).toHaveValue('English (United States)'));
    expect(screen.getByText('Also used for imports and exports.')).toBeVisible();
    await expectNoA11yViolations(container);

    // only English is switched on: German is not offered
    await user.click(language);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['English']);
    await user.keyboard('{Escape}');

    await user.clear(format);
    await user.type(format, 'india');
    expect(
      screen.getAllByRole('option').some((o) => o.textContent?.includes('English (India)')),
    ).toBe(true);
    // each format shows how it writes a day and a number
    expect(screen.getByRole('option', { name: /English \(India\)/ })).toHaveTextContent(
      '15/12/2026 · 1,234.50',
    );
    await user.click(screen.getByRole('option', { name: /English \(India\)/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value.locale).toBe('en-IN'),
    );
    // the session follows: everyone without a format of their own now sees en-IN
    const me = await authApi.getMe();
    expect(me.tenant.locale).toBe('en-IN');
    expect(me.effective_locale).toBe('en-IN');
  });

  it('a new country suggests its date and number format; it is used only when chosen (ED-87)', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="organisation" />);
    const country = await screen.findByRole('combobox', { name: /^Country/ });
    await waitFor(() => expect(country).toHaveValue('India'));
    expect(screen.queryByTestId('org-locale-suggestion')).not.toBeInTheDocument();
    await user.clear(country);
    await user.type(country, 'Germany');
    await user.keyboard('{ArrowDown}{Enter}');
    const suggestion = await screen.findByTestId('org-locale-suggestion');
    expect(suggestion).toHaveTextContent(
      'The usual date and number format in Germany is German (Germany) (15.12.2026, 1.234,50).',
    );
    const format = screen.getByRole('combobox', { name: /^Default date and number format/ });
    // a suggestion, not a silent change
    expect(format).toHaveValue('English (United States)');
    await user.click(screen.getByRole('button', { name: 'Use German (Germany)' }));
    expect(format).toHaveValue('German (Germany)');
    expect(screen.queryByTestId('org-locale-suggestion')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value).toMatchObject({
        country: 'DE',
        locale: 'de-DE',
      }),
    );
  });

  it('the API refuses a language that is not switched on and a format not of the list', async () => {
    const current = await organisationSettingsApi.get();
    await expect(
      organisationSettingsApi.put({ ...current.value, language: 'de' }, current.etag),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      organisationSettingsApi.put({ ...current.value, locale: 'Klingon' }, current.etag),
    ).rejects.toMatchObject({ status: 422 });
    const saved = await organisationSettingsApi.put(
      { ...current.value, locale: 'DE_de' },
      current.etag,
    );
    expect(saved.value.locale).toBe('de-DE');
  });
});
