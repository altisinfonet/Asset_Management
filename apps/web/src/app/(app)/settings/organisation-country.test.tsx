import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { organisationSettingsApi } from '@/lib/onboarding/api';
import { planApi } from '@/lib/plan/api';
import { MOCK_ACCOUNTS, MOCK_FRESH_TENANT } from '@/mocks/fixtures';
import { updateState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { PlanScreen } from './plan-screen';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function setMockPlan(plan: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  window.localStorage.setItem('at-mock-plan', JSON.stringify({ plan, ...extra }));
}

/** Chooses `name` in a searchable select (types, then picks the one option). */
async function choose(user: ReturnType<typeof userEvent.setup>, box: HTMLElement, name: string) {
  await user.clear(box);
  await user.type(box, name);
  await user.click(await screen.findByRole('option', { name }));
}

describe('Settings > Organisation: the country and what follows from it (ED-86)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('shows the country, the first day of the week and the financial year with their defaults', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="organisation" />);
    const country = await screen.findByRole('combobox', { name: /^Country/ });
    await waitFor(() => expect(country).toHaveValue('India'));
    expect(screen.getByRole('combobox', { name: /^First day of the week/ })).toHaveTextContent(
      'Monday',
    );
    expect(screen.getByRole('combobox', { name: /^Financial year starts in/ })).toHaveTextContent(
      'April to March',
    );
    // 0.8.2: one-line hints; the longer explanation (who pays is set elsewhere) is behind the Money group's "i" button
    expect(screen.getByText('Choosing it suggests the other settings.')).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'More about the currency of costs' }));
    expect(
      within(screen.getByTestId('org-money-about')).getByText(
        /is set in Settings > Plan and billing/,
      ),
    ).toBeVisible();
    expect(
      within(screen.getByTestId('org-money-about')).getByRole('link', {
        name: /Learn more in the guide/,
      }),
    ).toHaveAttribute('href', expect.stringContaining('/help/12-set-up-your-organisation/'));
  });

  it('a new country proposes its week and year at once, offers its currency, and saves all of them', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="organisation" />);
    const country = await screen.findByRole('combobox', { name: /^Country/ });
    await waitFor(() => expect(country).toHaveValue('India'));
    await choose(user, country, 'United States');
    const note = await screen.findByTestId('org-country-suggestion');
    expect(note).toHaveTextContent(/usual ones in United States/);
    expect(screen.getByRole('combobox', { name: /^First day of the week/ })).toHaveTextContent(
      'Sunday',
    );
    expect(screen.getByRole('combobox', { name: /^Financial year starts in/ })).toHaveTextContent(
      'January to December',
    );
    // the currency stays until chosen (USD here already)
    await choose(user, country, 'Germany');
    expect(
      within(await screen.findByTestId('org-country-suggestion')).getByText(
        /usual currency in Germany is EUR/,
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Use EUR' }));
    expect(screen.getByRole('combobox', { name: /^Currency/ })).toHaveTextContent(/^EUR/);
    expect(screen.getByRole('combobox', { name: /^First day of the week/ })).toHaveTextContent(
      'Monday',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value).toMatchObject({
        country: 'DE',
        base_currency: 'EUR',
        first_day_of_week: 1,
        financial_year_start_month: 1,
      }),
    );
  });

  it('the week and the year can differ from the country; the API refuses an unknown country', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="organisation" />);
    await screen.findByRole('combobox', { name: /^Country/ });
    await user.click(screen.getByRole('combobox', { name: /^Financial year starts in/ }));
    await user.click(await screen.findByRole('option', { name: 'July to June' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Organisation saved')).toBeVisible();
    const saved = await organisationSettingsApi.get();
    expect(saved.value).toMatchObject({ country: 'IN', financial_year_start_month: 7 });
    await expect(
      organisationSettingsApi.put({ ...saved.value, country: 'XX' }, saved.etag),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('read-only for people who cannot change it', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(<SettingsSectionScreen section="organisation" />);
    expect(await screen.findByTestId('org-country-value')).toHaveTextContent('India');
    expect(screen.getByText('April to March')).toBeVisible();
  });
});

describe("The set-up guide's first step: the country (ED-86)", () => {
  const OWNER = 'olivia.owner@example.org';
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
    updateState((state) => {
      state.users[OWNER] = {
        id: 'user-fresh-owner',
        email: OWNER,
        display_name: 'Olivia Owner',
        role: 'tenant_admin',
        permissions: ['*'],
        mfa: false,
        tenantName: MOCK_FRESH_TENANT,
      };
    });
    seedSession(OWNER);
  });

  it('asks the country with the name; the next step then suggests its currency', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="setup" />);
    const details = await screen.findByTestId('setup-step-details');
    const country = await within(details).findByRole('combobox', { name: /^Country/ });
    await choose(user, country, 'Australia');
    expect(
      await within(details).findByText(
        /The next step suggests AUD, the usual currency in Australia/,
      ),
    ).toBeVisible();
    expect(
      within(details).getByRole('combobox', { name: /^Financial year starts in/ }),
    ).toHaveTextContent('July to June');
    await user.click(within(details).getByRole('button', { name: /Save and continue|Save/ }));
    await waitFor(async () =>
      expect((await organisationSettingsApi.get()).value).toMatchObject({
        country: 'AU',
        base_currency: 'AUD',
        financial_year_start_month: 7,
        first_day_of_week: 1,
      }),
    );
  });
});

describe('Billing details for any country (ED-86)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  const openCard = async () => {
    seedSession();
    renderApp(<PlanScreen />);
    const card = await screen.findByTestId('plan-billing');
    await within(card).findByRole('textbox', { name: /^Legal name/ });
    return card;
  };

  it('India keeps the GST state and the GSTIN; another country brings its own fields', async () => {
    const user = userEvent.setup();
    setMockPlan({ key: 'starter', provider: 'razorpay', assetsInUse: 30 });
    const card = await openCard();
    expect(within(card).getByRole('textbox', { name: /^PIN code/ })).toHaveValue('700016');
    expect(within(card).getByRole('textbox', { name: /^GSTIN/ })).toBeVisible();
    expect(within(card).queryByText(/export of services/)).not.toBeInTheDocument();

    await choose(
      user,
      within(card).getByRole('combobox', { name: /^Country of the payer/ }),
      'United States',
    );
    expect(within(card).queryByRole('textbox', { name: /^GSTIN/ })).not.toBeInTheDocument();
    expect(within(card).getByRole('textbox', { name: /^ZIP code/ })).toBeVisible();
    expect(within(card).getByRole('combobox', { name: /^State/ })).toBeVisible();
    // 0.8.2: the GST rule of 2026-12-15 (an Indian card or UPI pays GST; a card from abroad is an export)
    expect(within(card).getByTestId('billing-export-note')).toHaveTextContent(
      'GST is added when you pay with a card or UPI from India. If you pay with a card issued outside India, the invoice is an export of services without GST.',
    );
    // the ZIP code and the state are asked for, before anything is sent
    const zip = within(card).getByRole('textbox', { name: /^ZIP code/ });
    await user.clear(zip);
    await user.type(zip, '9501');
    await user.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(
      await within(card).findByText('This is not a ZIP code of United States. For example 95014.'),
    ).toBeVisible();
    expect(within(card).getByText('Choose the state.')).toBeVisible();
    await user.clear(zip);
    await user.type(zip, '01103');
    await user.click(within(card).getByRole('combobox', { name: /^State/ }));
    await user.click(await screen.findByRole('option', { name: 'Massachusetts' }));
    await user.click(within(card).getByRole('combobox', { name: /^Tax ID type/ }));
    await user.click(await screen.findByRole('option', { name: 'EIN (United States)' }));
    await user.type(within(card).getByRole('textbox', { name: /^Tax ID/ }), '123456789');
    await user.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(await screen.findByText('Billing details saved.')).toBeVisible();
    const saved = await planApi.billingDetails();
    expect(saved).toMatchObject({
      country: 'US',
      region: 'MA',
      postal_code: '01103',
      state_code: null,
      gstin: null,
      tax_id_type: 'us_ein',
      tax_id: '12-3456789',
    });
  });

  it('Germany: a free region, its postal code and an EU VAT number checked here first', async () => {
    const user = userEvent.setup();
    setMockPlan({ key: 'free', provider: 'razorpay', assetsInUse: 10 }, { billing: 'empty' });
    const card = await openCard();
    const { container } = { container: card };
    await choose(
      user,
      within(card).getByRole('combobox', { name: /^Country of the payer/ }),
      'Germany',
    );
    await user.type(
      within(card).getByRole('textbox', { name: /^Legal name/ }),
      'Grünwald Schulverbund e.V.',
    );
    await user.type(
      within(card).getByRole('textbox', { name: /^Address(?! line 2)/ }),
      'Hauptstraße 5',
    );
    await user.type(within(card).getByRole('textbox', { name: /^City/ }), 'München');
    await user.type(within(card).getByRole('textbox', { name: /^Postal code/ }), '80331');
    await user.type(
      within(card).getByRole('textbox', { name: /^State, province or region/ }),
      'Bayern',
    );
    await user.click(within(card).getByRole('combobox', { name: /^Tax ID type/ }));
    await user.click(await screen.findByRole('option', { name: 'EU VAT number' }));
    const vat = within(card).getByRole('textbox', { name: /^Tax ID/ });
    await user.type(vat, '12345');
    await user.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(await within(card).findByText('This is not a valid EU VAT number.')).toBeVisible();
    await user.clear(vat);
    await user.type(vat, '123 456 789');
    // ED-88: the payer's country decides the plan's currency and the providers of Pay with: the plan is read again
    const planReads = vi.spyOn(planApi, 'get');
    await user.click(within(card).getByRole('button', { name: 'Save billing details' }));
    expect(await screen.findByText('Billing details saved.')).toBeVisible();
    await waitFor(() => expect(planReads).toHaveBeenCalled());
    planReads.mockRestore();
    expect(await planApi.billingDetails()).toMatchObject({
      country: 'DE',
      legal_name: 'Grünwald Schulverbund e.V.',
      region: 'Bayern',
      tax_id_type: 'eu_vat',
      tax_id: 'DE123456789',
    });
    await expectNoA11yViolations(container);
  });
});
