import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, I18nProvider } from '@/i18n';
import type { HistoryEvent } from '@/lib/registry/types';
import { renderApp } from '@/test/render';
import { describeEvent, HistoryList } from './history-timeline';

const { t, formatDate } = createTranslator({ locale: 'en-GB', timeZone: 'UTC' });
const describeAs = (
  event_type: HistoryEvent['event_type'],
  payload: Record<string, unknown>,
  templateName?: (key: string) => string | undefined,
) => describeEvent({ event_type, payload }, t, formatDate, templateName);

describe('describeEvent', () => {
  it('names a label template by its catalogue name, never by its key', () => {
    const payload = { template_key: 'letter-30up-qr', copies: 1 };
    expect(describeAs('label_printed', payload, () => 'US Letter 30-up, QR')).toEqual({
      sentence: 'Label printed',
      details: ['US Letter 30-up, QR'],
    });
    expect(describeAs('label_printed', payload).details).toEqual([]);
  });

  it('says a loan in one sentence with its due date', () => {
    expect(
      describeAs('checked_out', {
        target_name: 'Julie Dahl',
        loaner_pool_id: 'p',
        expected_return: '2026-12-10',
      }),
    ).toEqual({ sentence: 'Lent to Julie Dahl', details: ['due back 10 Dec 2026'] });
  });

  it('labels the fields of an update and skips names it does not know', () => {
    expect(
      describeAs('updated', { fields: ['notes', 'purchase_cost_minor', 'currency', 'zzz'] })
        .details,
    ).toEqual(['Notes, Cost']);
  });

  it('tells a loss, a cancelled repair, a disposal and an undo apart', () => {
    expect(describeAs('status_changed', { action: 'lost' }).sentence).toBe(
      'Marked as lost or stolen',
    );
    expect(describeAs('repair_completed', { outcome: 'cancelled', title: 'Screen' })).toEqual({
      sentence: 'Repair cancelled',
      details: ['Screen'],
    });
    expect(describeAs('archived', { disposal: { reason: 'sold' } })).toEqual({
      sentence: 'Disposed of',
      details: ['Sold'],
    });
    expect(describeAs('custody_undone', { undone: 'checkout', target_name: 'Ann' })).toEqual({
      sentence: 'Check-out undone',
      details: ['Ann'],
    });
  });
});

describe('HistoryList day headings', () => {
  afterEach(() => vi.useRealTimers());

  const event = (id: string, at: string): HistoryEvent => ({
    id,
    asset_id: 'a',
    at,
    event_type: 'restored',
    actor_type: 'system',
    payload: {},
  });

  it("names Today, Yesterday and older days once each, by the viewer's time zone", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23 Dec 20:00 UTC is already 24 Dec 01:30 in India
    vi.setSystemTime(new Date('2026-12-23T20:00:00Z'));
    renderApp(
      <I18nProvider locale="en-GB" timeZone="Asia/Kolkata">
        <HistoryList
          label="History"
          events={[
            event('1', '2026-12-23T19:00:00Z'), // 24 Dec there, 23 Dec in UTC
            event('2', '2026-12-23T18:00:00Z'), // 23:30 on 23 Dec there
            event('3', '2026-12-23T04:00:00Z'),
            event('4', '2026-12-10T12:00:00Z'),
          ]}
        />
      </I18nProvider>,
    );
    const list = screen.getByRole('list', { name: 'History' });
    const headings = within(list)
      .getAllByRole('heading')
      .map((h) => h.textContent);
    expect(headings).toEqual(['Today', 'Yesterday', '10 Dec 2026']);
    const items = within(list).getAllByRole('listitem');
    expect(within(items[1]!).getByRole('heading')).toHaveTextContent('Yesterday');
    expect(within(items[2]!).queryByRole('heading')).toBeNull();
  });
});

describe("describeEvent: the receiver's confirmation", () => {
  it('says how a hand-over was confirmed, reported or sorted', () => {
    expect(describeAs('receipt_confirmed', { via: 'on_the_spot', device: 'web' }).sentence).toBe(
      'Receipt confirmed, on the spot (web)',
    );
    expect(describeAs('receipt_confirmed', { via: 'email' }).sentence).toBe(
      'Receipt confirmed by e-mail link',
    );
    expect(describeAs('receipt_reported', { via: 'on_the_spot', device: 'phone' }).sentence).toBe(
      'Reported as not right, on the spot (phone)',
    );
    expect(describeAs('receipt_reported', { via: 'email' }).sentence).toBe(
      'Reported as not right by e-mail link',
    );
    expect(describeAs('receipt_sorted', {}).sentence).toBe('Report marked as sorted');
  });
});
