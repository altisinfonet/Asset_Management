import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReceiptConfirmation } from '@/lib/custody/receipt';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { server } from '@/mocks/server';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ReceiptStatus } from './receipt-status';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const ID = '0190a6b2-0000-7000-8000-00000000abcd';
const base: ReceiptConfirmation = {
  assignment_id: ID,
  asset_id: '0190a6b2-0000-7000-8000-00000000aaaa',
  asset: { asset_tag: 'AT-1', name: null, model_name: null },
  person_id: '0190a6b2-0000-7000-8000-00000000bbbb',
  person_name: 'Asha',
  checked_out_at: '2026-12-20T09:00:00Z',
  checked_out_by: { id: '0190a6b2-0000-7000-8000-00000000cccc', name: 'Rahul' },
  state: 'pending',
  answered_at: null,
  via: null,
  device: null,
  typed_name: null,
  staff_user: null,
  comment: null,
  sorted_at: null,
  sorted_by: null,
  link_sent_at: '2026-12-23T09:00:00Z',
  can_send_link: true,
};

function show(over: Partial<ReceiptConfirmation>) {
  server.use(
    http.get('*/v1/assignments/:id/receipt', () => HttpResponse.json({ ...base, ...over })),
  );
  return renderApp(<ReceiptStatus assignmentId={ID} />);
}

describe('ReceiptStatus', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });

  it('says it is waiting and when the link was sent, with both actions', async () => {
    show({});
    expect(await screen.findByText(/^Waiting for confirmation · link sent .*Dec/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send the link again' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Confirm on this screen' })).toHaveAttribute(
      'href',
      `/hand-over?assignment=${ID}`,
    );
  });

  it('disables sending again without an e-mail address and says why', async () => {
    show({ link_sent_at: null, can_send_link: false });
    expect(
      await screen.findByText('Waiting for confirmation · not sent: no e-mail address'),
    ).toBeVisible();
    const send = screen.getByRole('button', { name: 'Send the link again' });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription('Asha has no e-mail address');
  });

  it('says who confirmed on the screen', async () => {
    show({
      state: 'accepted',
      via: 'on_the_spot',
      typed_name: 'Asha',
      staff_user: { id: 's', name: 'Rahul' },
      answered_at: '2026-12-23T10:42:00Z',
    });
    expect(
      await screen.findByText(/^Confirmed by Asha \(on Rahul's screen\), .*Dec/),
    ).toBeVisible();
  });

  it('says it was confirmed by e-mail link', async () => {
    show({ state: 'accepted', via: 'email', answered_at: '2026-12-23T10:42:00Z' });
    expect(await screen.findByText(/^Confirmed by e-mail link, .*Dec/)).toBeVisible();
  });

  it("shows a report in the receiver's words with what staff can do", async () => {
    show({ state: 'declined', comment: 'No charger', answered_at: '2026-12-23T10:42:00Z' });
    expect(await screen.findByText('Reported as not right by Asha: No charger')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mark as sorted' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send the link again' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Confirm on this screen' })).toBeVisible();
  });

  it('says who sorted a report and offers nothing more', async () => {
    show({
      state: 'declined',
      sorted_at: '2026-12-23T11:00:00Z',
      sorted_by: { id: 'u', name: 'Alice Owner' },
    });
    expect(await screen.findByText(/^Sorted by Alice Owner, .*Dec/)).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers no buttons to somebody who may not check out', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    show({});
    expect(await screen.findByText(/^Waiting for confirmation/)).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
