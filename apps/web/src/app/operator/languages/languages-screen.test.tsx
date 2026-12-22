import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { languagesApi } from '@/lib/languages';
import { setOperatorCsrfToken } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { mutateOperator, operatorState, resetOperatorState } from '@/mocks/operator-state';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { LanguagesScreen } from './languages-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

function signIn() {
  mutateOperator((state) => {
    state.session = {
      id: 'op-sess-test',
      csrf: 'op-csrf-test',
      createdAt: new Date().toISOString(),
    };
  });
  setOperatorCsrfToken(undefined);
}

describe('Operator console: Languages (ED-87)', () => {
  beforeEach(() => {
    resetMockState();
    resetOperatorState();
    resetRouter();
    signIn();
  });

  it('lists the seven languages; switching one on offers it to customers at once, audited', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(
      <OperatorSessionProvider>
        <LanguagesScreen />
      </OperatorSessionProvider>,
    );
    const table = await screen.findByRole('table', { name: 'Languages' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(8));
    expect(within(table).getByText('Source language: always on')).toBeVisible();
    expect(within(table).getByText('Deutsch')).toBeVisible();
    expect(within(table).getByText('العربية')).toHaveAttribute('dir', 'rtl');
    expect(within(table).getByText('বাংলা')).toBeVisible();
    await expectNoA11yViolations(container);
    expect((await languagesApi.list()).find((l) => l.code === 'de')?.available).toBe(false);

    const offer = screen.getByRole('checkbox', { name: 'Offer German' });
    expect(offer).not.toBeChecked();
    await user.click(offer);
    expect(await screen.findByText('German updated')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'Offer German' })).toBeChecked(),
    );
    const german = (await languagesApi.list()).find((l) => l.code === 'de')!;
    expect(german).toMatchObject({ available: true, beta: true });
    expect(operatorState().audit[0]).toMatchObject({ action: 'operator.language.updated' });
  });
});
