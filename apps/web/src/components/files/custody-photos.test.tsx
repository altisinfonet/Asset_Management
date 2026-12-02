import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { HistoryEventItem } from '@/components/registry/history-timeline';
import type { HistoryEvent } from '@/lib/registry/types';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { setMockScanDelay } from '@/mocks/m2-handlers';
import { uid } from '@/mocks/registry-fixtures';
import { mutateRegistry, registry, resetRegistry } from '@/mocks/registry-state';
import { expectNoA11yViolations } from '@/test/axe';
import { renderApp, seedSession } from '@/test/render';
import {
  CustodyPhotosSection,
  custodyEventLabel,
  eventPhotoIds,
  photoOwnerOf,
} from './custody-photos';

const HANDOVER = uid('attachment', 101);

/** The fixture's custody events with photos (one check-out, one check-in of the same period). */
function photoEvents() {
  const events = registry().history.filter((e) => eventPhotoIds(e).length > 0) as HistoryEvent[];
  const checkout = events.find((e) => e.event_type === 'checked_out')!;
  const checkin = events.find((e) => e.event_type === 'checked_in')!;
  return { checkout, checkin, assetId: checkout.asset_id };
}

const t = (key: string, values?: Record<string, unknown>) =>
  values?.name ? `${key}:${String(values.name)}` : key;

describe('photoOwnerOf and custodyEventLabel', () => {
  it('finds the record the photos were linked to', () => {
    const base = { assignment_id: null, payload: {} } as const;
    expect(
      photoOwnerOf({ ...base, event_type: 'checked_out', payload: { assignment_id: 'a1' } }),
    ).toEqual({ type: 'assignment', id: 'a1' });
    expect(photoOwnerOf({ ...base, event_type: 'checked_in', assignment_id: 'a2' })).toEqual({
      type: 'assignment',
      id: 'a2',
    });
    expect(
      photoOwnerOf({
        ...base,
        event_type: 'transferred',
        payload: { from_assignment_id: 'old', to_assignment_id: 'new' },
      }),
    ).toEqual({ type: 'assignment', id: 'new' });
    expect(
      photoOwnerOf({ ...base, event_type: 'repair_opened', payload: { repair_id: 'r1' } }),
    ).toEqual({ type: 'maintenance_record', id: 'r1' });
    expect(photoOwnerOf({ ...base, event_type: 'checked_out' })).toBeNull();
    expect(photoOwnerOf({ ...base, event_type: 'updated' })).toBeNull();
  });

  it('names the event by its holder', () => {
    expect(
      custodyEventLabel(
        { event_type: 'checked_out', payload: { target_name: 'A. Chen' } },
        t as never,
      ),
    ).toBe('custodyPhotos.events.checked_out:A. Chen');
    expect(
      custodyEventLabel(
        { event_type: 'transferred', payload: { to: { name: 'B. Diaz' } } },
        t as never,
      ),
    ).toBe('custodyPhotos.events.transferred:B. Diaz');
    expect(custodyEventLabel({ event_type: 'checked_in', payload: {} }, t as never)).toBe(
      'custodyPhotos.eventsUnnamed.checked_in',
    );
  });
});

describe('photos under a History event', () => {
  beforeEach(() => {
    resetRegistry();
    seedSession(MOCK_ACCOUNTS.owner);
    setMockScanDelay(0);
  });

  it('shows the thumbnails of a check-out and opens one at full size', async () => {
    const { checkout } = photoEvents();
    const { container } = renderApp(
      <ol>
        <HistoryEventItem event={checkout} />
      </ol>,
    );
    const grid = await screen.findByRole('list', { name: 'Photos of this event' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(1);
    // the count stays as text
    expect(screen.getByText('1 photo')).toBeVisible();
    const open = await within(grid).findByRole('button', { name: 'Open the photo handover.jpg' });
    await expectNoA11yViolations(container);
    await userEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'handover.jpg' });
    expect(within(dialog).getByRole('img')).toHaveAccessibleName(/handover\.jpg, Check-out to/);
    const link = within(dialog).getByRole('link', { name: 'Open the original in a new tab' });
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('says when a photo of a check-in was removed', async () => {
    const { checkin } = photoEvents();
    renderApp(
      <ol>
        <HistoryEventItem event={checkin} />
      </ol>,
    );
    const grid = await screen.findByRole('list', { name: 'Photos of this event' });
    expect(
      await within(grid).findByRole('button', { name: 'Open the photo bezel-damage.jpg' }),
    ).toBeVisible();
    expect(within(grid).getByText('Photo removed')).toBeVisible();
    expect(screen.getByText('2 photos')).toBeVisible();
  });

  it('shows the state of a photo that is still being checked or was rejected', async () => {
    const { checkout } = photoEvents();
    mutateRegistry((data) => {
      const handover = data.attachments.find((a) => a.id === HANDOVER)!;
      handover.scan_status = 'infected';
      handover.scan_result = 'infected';
    });
    renderApp(
      <ol>
        <HistoryEventItem event={checkout} />
      </ol>,
    );
    const grid = await screen.findByRole('list', { name: 'Photos of this event' });
    expect(await within(grid).findByText('Rejected')).toBeVisible();
    expect(within(grid).queryByRole('button')).toBeNull();
  });

  it('shows the thumbnails to a Viewer (attachment:read), like the Attachments tab', async () => {
    const { checkout } = photoEvents();
    seedSession(MOCK_ACCOUNTS.viewer);
    renderApp(
      <ol>
        <HistoryEventItem event={checkout} />
      </ol>,
    );
    expect(
      await screen.findByRole('button', { name: 'Open the photo handover.jpg' }),
    ).toBeVisible();
  });
});

describe('CustodyPhotosSection', () => {
  beforeEach(() => {
    resetRegistry();
    seedSession(MOCK_ACCOUNTS.owner);
    setMockScanDelay(0);
  });

  it('lists the photos of every custody event, newest first, read-only', async () => {
    const { assetId } = photoEvents();
    const { container } = renderApp(<CustodyPhotosSection assetId={assetId} />);
    expect(
      screen.getByRole('heading', { name: 'Check-out and check-in photos' }),
    ).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Check-out and check-in photos' });
    await waitFor(() => expect(within(list).getByText('handover.jpg')).toBeVisible());
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    // the check-in (newer) comes first, the hand-over last
    expect(rows[0]).toHaveTextContent('bezel-damage.jpg');
    expect(rows[0]).toHaveTextContent(/Check-in from /);
    expect(rows[1]).toHaveTextContent('Photo removed');
    expect(rows[2]).toHaveTextContent('handover.jpg');
    expect(rows[2]).toHaveTextContent(/Check-out to /);
    expect(rows[2]).toHaveTextContent(/by /);
    // nothing to delete here
    expect(within(list).queryByRole('button', { name: /Delete/ })).toBeNull();
    await expectNoA11yViolations(container);
    await userEvent.click(
      within(rows[0]!).getByRole('button', { name: 'Open the photo bezel-damage.jpg' }),
    );
    expect(await screen.findByRole('dialog', { name: 'bezel-damage.jpg' })).toBeVisible();
  });

  it('says so when the asset has no custody photos', async () => {
    const { assetId } = photoEvents();
    mutateRegistry((data) => {
      for (const e of data.history) if (e.asset_id === assetId) delete e.payload?.attachment_ids;
    });
    renderApp(<CustodyPhotosSection assetId={assetId} />);
    expect(
      await screen.findByText(
        'No photos were taken when this asset was checked out, checked in or transferred.',
      ),
    ).toBeVisible();
  });

  it('a site-limited user sees the photos of an asset in the scope, nothing outside it', async () => {
    const { assetId } = photoEvents();
    const room = registry().locations.find((l) => l.name === 'Room 101')!;
    const other = registry().locations.find((l) => l.name !== 'Room 101' && !l.archived_at)!;
    seedSession(MOCK_ACCOUNTS.scopedTechnician);
    mutateRegistry((data) => {
      data.assets.find((a) => a.id === assetId)!.location_id = room.id;
    });
    const inside = renderApp(<CustodyPhotosSection assetId={assetId} />);
    const list = await screen.findByRole('list', { name: 'Check-out and check-in photos' });
    expect(await within(list).findByText('handover.jpg')).toBeVisible();
    inside.unmount();

    // outside the scope the asset (and its history) is a 404, and so is its file list
    mutateRegistry((data) => {
      data.assets.find((a) => a.id === assetId)!.location_id = other.id;
    });
    renderApp(<CustodyPhotosSection assetId={assetId} />);
    expect(await screen.findByText('We could not load this. Try again.')).toBeVisible();
    expect(screen.queryByText('handover.jpg')).toBeNull();
  });
});
