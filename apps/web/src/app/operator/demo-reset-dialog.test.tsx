import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { setOperatorCsrfToken, type OperatorOrganisation } from '@/lib/operator/api';
import { OperatorSessionProvider } from '@/lib/operator/session';
import { MOCK_ORGANISATIONS, mutateOperator, operatorState } from '@/mocks/operator-state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { server } from '@/mocks/server';
import { DemoResetDialog } from './demo-reset-dialog';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const SENTENCE =
  'This deletes everything in Axemtra Sales Demo and fills it with fresh demo data. Your Owner login stays.';
const PATH = '*/v1/operator/organisations/:id/demo-reset';

function organisation(): OperatorOrganisation {
  const found = operatorState().organisations.find((o) => o.id === MOCK_ORGANISATIONS.salesDemo)!;
  return found as unknown as OperatorOrganisation;
}

function dialog(language?: 'bn') {
  const element = <DemoResetDialog organisation={organisation()} open onOpenChange={() => {}} />;
  return renderApp(
    <OperatorSessionProvider>
      {language ? (
        <I18nProvider language={language} locale="bn-IN">
          {element}
        </I18nProvider>
      ) : (
        element
      )}
    </OperatorSessionProvider>,
  );
}

const tick = () => act(() => vi.advanceTimersByTimeAsync(2000));

describe('DemoResetDialog (ED-110)', () => {
  let posts = 0;
  const count = ({ request }: { request: Request }) => {
    if (request.method === 'POST' && request.url.endsWith('/demo-reset')) posts += 1;
  };

  beforeEach(() => {
    resetRouter();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mutateOperator((state) => {
      state.session = { id: 'op-sess-test', csrf: 'op-csrf-test', createdAt: '2026-12-24' };
    });
    setOperatorCsrfToken('op-csrf-test');
    posts = 0;
    server.events.on('request:start', count);
  });
  afterEach(() => {
    server.events.removeListener('request:start', count);
    vi.useRealTimers();
  });

  const confirmButton = () => screen.getByRole('button', { name: 'Reset demo data' });

  it('confirms with the sentence, sends one request, and follows it to Done', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    dialog();
    const box = await screen.findByRole('dialog', { name: 'Reset demo data' });
    expect(box).toHaveAccessibleDescription(SENTENCE);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    await expectNoA11yViolations(box);

    await user.click(confirmButton());
    const status = within(box).getByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Resetting…'));
    expect(confirmButton()).toBeDisabled();
    await user.click(confirmButton());
    expect(posts).toBe(1);

    await tick();
    expect(status).toHaveTextContent('Resetting…');
    await tick();
    await waitFor(() => expect(status).toHaveTextContent('Done: demo data reset'));
    expect(status).toHaveTextContent('1,240 records written');
    expect(status).toHaveTextContent(/Finished: .*\d/);
    expect(screen.queryByRole('button', { name: 'Reset demo data' })).toBeNull();
  });

  it('shows a reset started somewhere else as running', async () => {
    mutateOperator((state) => {
      state.demoReset = { requested_at: new Date().toISOString(), finished_at: null, reads: 0 };
    });
    dialog();
    const box = await screen.findByRole('dialog');
    await waitFor(() => expect(within(box).getByRole('status')).toHaveTextContent('Resetting…'));
    expect(confirmButton()).toBeDisabled();
    await tick();
    await waitFor(() =>
      expect(within(box).getByRole('status')).toHaveTextContent('Done: demo data reset'),
    );
    expect(posts).toBe(0);
  });

  it.each([
    [409, 'conflict', 'A reset of this organisation is already running.'],
    [503, 'unavailable', 'The reset could not be queued. Try again in a moment.'],
  ])('shows the sentence of a %i', async (status, code, detail) => {
    server.use(http.post(PATH, () => HttpResponse.json({ status, code, detail }, { status })));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    dialog();
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    await user.click(confirmButton());
    expect(await screen.findByText(detail)).toBeVisible();
    expect(confirmButton()).toBeEnabled();
  });

  it('shows Failed with the reason, and allows another try', async () => {
    const reason = 'The reset failed: TypeError. Press Reset demo data again.';
    let reads = 0;
    server.use(
      http.get(PATH, () => {
        reads += 1;
        const state = reads === 1 ? 'running' : 'failed';
        return HttpResponse.json({
          state,
          requested_at: new Date().toISOString(),
          finished_at: null,
          written: null,
          reason: state === 'failed' ? reason : null,
        });
      }),
    );
    dialog();
    const box = await screen.findByRole('dialog');
    const status = within(box).getByRole('status');
    await waitFor(() => expect(status).toHaveTextContent('Resetting…'));
    await tick();
    await waitFor(() => expect(status).toHaveTextContent('Failed'));
    expect(status).toHaveTextContent(reason);
    expect(confirmButton()).toBeEnabled();
  });

  it('shows the last result on open, in Bengali with Latin digits', async () => {
    mutateOperator((state) => {
      state.demoReset = {
        requested_at: '2026-12-23T10:00:00Z',
        finished_at: '2026-12-23T10:01:00Z',
        reads: 2,
      };
    });
    dialog('bn');
    const last = await screen.findByTestId('demo-last-reset');
    await waitFor(() => expect(last).toHaveTextContent('শেষ রিসেট'));
    expect(last).toHaveTextContent('2026');
    expect(last).toHaveTextContent('1,240');
    expect(last.textContent).not.toMatch(/[০-৯]/);
  });
});
