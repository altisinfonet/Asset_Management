import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator } from '@/i18n/translator';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_ORGANISATIONS, mutateOperator } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { actionLabel, OperatorAuditScreen } from './audit-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function seed(extraEvents: number) {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
    for (let i = 0; i < extraEvents; i += 1) {
      state.audit.unshift({
        id: `0190a6b2-0000-7000-8000-0000000d${String(i).padStart(4, '0')}`,
        at: new Date(Date.now() - (extraEvents - i) * 1000).toISOString(),
        operator_id: null,
        operator_email: `try${i}@example.org`,
        action: 'operator.login',
        outcome: 'failed',
        organisation_id: null,
        organisation_name: null,
        ip: '198.51.100.7',
        detail: {},
      });
    }
  });
  setOperatorCsrfToken(undefined);
}

const renderAudit = () =>
  renderApp(
    <OperatorSessionProvider>
      <OperatorAuditScreen />
    </OperatorSessionProvider>,
  );

describe('OperatorAuditScreen', () => {
  beforeEach(() => resetRouter());

  it('shows the events in plain words and loads more through the cursor', async () => {
    seed(30);
    window.history.pushState({}, '', '/operator/audit/');
    const { container } = renderAudit();
    expect(await screen.findByText('try29@example.org')).toBeVisible();
    expect(screen.getAllByText('Sign-in').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Failed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Suspend organisation')).toBeNull(); // on the second page
    await expectNoA11yViolations(container);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Suspend organisation')).toBeVisible();
    expect(screen.getByText('Create organisation')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull());
  });

  it('narrows the log to one organisation from ?organisation=', async () => {
    seed(0);
    window.history.pushState({}, '', `/operator/audit/?organisation=${MOCK_ORGANISATIONS.globex}`);
    renderAudit();
    expect(await screen.findByText('Showing the events of Globex Clinics.')).toBeVisible();
    expect(screen.getByText('Suspend organisation')).toBeVisible();
    expect(screen.queryByText('Create organisation')).toBeNull();
    expect(screen.getByRole('link', { name: 'Show all events' })).toHaveAttribute(
      'href',
      '/operator/audit',
    );
  });

  it('names the actions Razorpay writes (ED-79)', () => {
    const { t } = createTranslator({ locale: 'en' });
    expect(actionLabel(t, 'operator.organisation.plan_checkout')).toBe('Plan paid by card');
    expect(actionLabel(t, 'operator.organisation.plan_payment')).toBe('Plan payment changed');
    expect(actionLabel(t, 'operator.organisation.something_new')).toBe(
      'operator.organisation.something_new',
    );
  });
});
