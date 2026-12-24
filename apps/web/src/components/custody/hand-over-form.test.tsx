import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '@/lib/query-client';
import { assetsApi, custodyApi, peopleApi } from '@/lib/registry/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { HandOverForm } from './hand-over-form';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/** A ready asset checked out to a person with confirmation asked. */
async function handedOver() {
  const asset = (
    await assetsApi.list({
      state_type: ['deployable'],
      assigned: false,
      sort: ['asset_tag'],
      limit: 1,
    })
  ).data[0]!;
  const person = (await peopleApi.list({ limit: 1, status: 'active' })).data[0]!;
  const done = await custodyApi.checkout(
    asset.id,
    { person_id: person.id, acceptance_required: true },
    { idempotencyKey: `key-hand-over-${asset.id}` },
  );
  return { asset, assignmentId: done.result.assignment.id };
}

/** The bodies posted to `confirm-here` (the mock answers them as usual). */
function spyAnswers() {
  const bodies: unknown[] = [];
  server.use(
    http.post('*/v1/assignments/:id/receipt/confirm-here', async ({ request }) => {
      bodies.push(await request.clone().json());
      return undefined;
    }),
  );
  return bodies;
}

describe('HandOverForm', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('confirms only when ticked, with the typed name, then thanks the receiver', async () => {
    const { asset, assignmentId } = await handedOver();
    const bodies = spyAnswers();
    const user = userEvent.setup();
    const view = renderApp(<HandOverForm assignmentId={assignmentId} />);

    const confirm = await screen.findByRole('button', { name: 'Confirm' });
    expect(screen.getByText(`Alice Owner is giving you ${asset.asset_tag}`)).toBeVisible();
    expect(screen.getByText("This is recorded with Alice Owner's account.")).toBeVisible();
    expect(confirm).toBeDisabled();
    await expectNoA11yViolations(view.container.ownerDocument.body);
    await user.click(screen.getByRole('checkbox', { name: `I received ${asset.asset_tag}` }));
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    expect(await screen.findByText('This field is required.')).toBeVisible();
    expect(bodies).toHaveLength(0);

    fireEvent.change(screen.getByRole('textbox', { name: /Your name/ }), {
      target: { value: 'Asha' },
    });
    await user.click(confirm);
    expect(await screen.findByRole('heading', { name: 'Thank you' })).toBeVisible();
    expect(bodies).toEqual([{ answer: 'confirmed', typed_name: 'Asha', device: 'web' }]);
    expect(screen.getByRole('link', { name: 'Back to the asset' })).toHaveAttribute(
      'href',
      `/assets/view?id=${asset.id}`,
    );
  });

  it('refuses a too long "What\'s wrong?" and sends a shorter one as not right', async () => {
    const { assignmentId } = await handedOver();
    const bodies = spyAnswers();
    const user = userEvent.setup();
    renderApp(<HandOverForm assignmentId={assignmentId} />);

    await user.click(await screen.findByRole('button', { name: "This isn't right" }));
    fireEvent.change(screen.getByRole('textbox', { name: /Your name/ }), {
      target: { value: 'Asha' },
    });
    const words = screen.getByRole('textbox', { name: /What's wrong\?/ });
    fireEvent.change(words, { target: { value: 'x'.repeat(501) } });
    expect(screen.getByText('501 / 500')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Use at most 500 characters.')).toBeVisible();
    expect(bodies).toHaveLength(0);

    fireEvent.change(words, { target: { value: 'No charger' } });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { name: 'Thank you' })).toBeVisible();
    expect(bodies).toEqual([
      { answer: 'not_right', typed_name: 'Asha', device: 'web', comment: 'No charger' },
    ]);
  });

  it("does not cache its unexpanded asset under the asset page's key", async () => {
    const { asset, assignmentId } = await handedOver();
    const client = createQueryClient({ retry: false });
    renderApp(
      <QueryClientProvider client={client}>
        <HandOverForm assignmentId={assignmentId} />
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: 'Confirm' });
    expect(client.getQueryData(['asset', asset.id, 'hand-over'])).toBeDefined();
    expect(client.getQueryData(['asset', asset.id])).toBeUndefined();
  });

  it('shows one sentence for a hand-over that has ended', async () => {
    const { asset, assignmentId } = await handedOver();
    await custodyApi.checkin(asset.id, {}, { idempotencyKey: `key-back-${asset.id}` });
    renderApp(<HandOverForm assignmentId={assignmentId} />);
    expect(await screen.findByText('This hand-over has ended.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to the asset' })).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument(),
    );
  });
});
