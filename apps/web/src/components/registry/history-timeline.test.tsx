import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n';
import type { HistoryEvent } from '@/lib/registry/types';
import { describeEvent } from './history-timeline';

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
