import { ApiError } from '@assettracker/api-client';
import { applyMe, resetI18nForTests } from '@/i18n';
import { NetworkError } from './auth-client';
import {
  amountExample,
  amountPlaceholder,
  closeBody,
  explainRepairFailure,
  formatMoney,
  isOpen,
  logBody,
  minorDigits,
  moneyInputValue,
  parseMoney,
  repairFieldErrors,
  validateClose,
  validateLog,
} from './repairs';

const NOW = new Date(2026, 11, 2, 10, 0, 0);

describe('money in the organisation currency (integer minor units)', () => {
  it('parses typed amounts strictly', () => {
    expect(parseMoney('', 'USD')).toBeNull();
    expect(parseMoney('64', 'USD')).toEqual({ amount_minor: 6400, currency: 'USD' });
    expect(parseMoney('64.1', 'USD')).toEqual({ amount_minor: 6410, currency: 'USD' });
    expect(parseMoney('1,250.00', 'INR')).toEqual({ amount_minor: 125000, currency: 'INR' });
    expect(parseMoney('64.105', 'USD')).toBe('invalid');
    expect(parseMoney('-5', 'USD')).toBe('invalid');
    expect(parseMoney('abc', 'USD')).toBe('invalid');
    expect(parseMoney('1200', 'JPY')).toEqual({ amount_minor: 1200, currency: 'JPY' });
    expect(parseMoney('12.5', 'JPY')).toBe('invalid');
    expect(minorDigits('EUR')).toBe(2);
  });

  it('reads and writes amounts in the person regional format', () => {
    try {
      applyMe({ effective_language: 'en', effective_locale: 'de-DE' });
      expect(parseMoney('1.250,50', 'EUR')).toEqual({ amount_minor: 125050, currency: 'EUR' });
      expect(parseMoney('289.50', 'EUR')).toEqual({ amount_minor: 28950, currency: 'EUR' });
      expect(parseMoney('1.250', 'EUR')).toEqual({ amount_minor: 125000, currency: 'EUR' });
      expect(moneyInputValue({ amount_minor: 125050, currency: 'EUR' })).toBe('1250,50');
      expect(amountPlaceholder('EUR')).toBe('0,00');
      expect(amountExample('EUR')).toBe('1.234,50');
      applyMe({ effective_language: 'en', effective_locale: 'fr-FR' });
      expect(parseMoney('1\u202f250,5', 'EUR')).toEqual({ amount_minor: 125050, currency: 'EUR' });
      expect(amountExample('JPY')).toBe('1\u202f234');
      applyMe({ effective_language: 'en', effective_locale: 'en-IN' });
      expect(parseMoney('1,25,000.75', 'INR')).toEqual({ amount_minor: 12500075, currency: 'INR' });
      expect(amountPlaceholder('INR')).toBe('0.00');
    } finally {
      resetI18nForTests();
    }
  });

  it('shows amounts with the currency code', () => {
    expect(moneyInputValue({ amount_minor: 6410, currency: 'USD' })).toBe('64.10');
    expect(formatMoney({ amount_minor: 6410, currency: 'USD' })).toBe('USD 64.10');
    expect(formatMoney(null)).toBe('');
  });
});

describe('log a repair (the web dialog)', () => {
  const form = { date: '2026-12-02', what: 'Cracked screen', details: '', cost: '', statusId: '' };

  it('needs what happened, a real past date and a valid cost', () => {
    expect(validateLog(form, 'USD', NOW)).toEqual({});
    expect(validateLog({ ...form, what: ' ' }, 'USD', NOW)).toEqual({
      title: 'Describe what needs doing.',
    });
    expect(validateLog({ ...form, cost: '1.234' }, 'USD', NOW).cost).toBe(
      'Amounts in USD have at most 2 decimal places.',
    );
    expect(validateLog({ ...form, cost: '12,5' }, 'USD', NOW).cost).toBe(
      'Enter an amount such as 1,234.50.',
    );
    expect(validateLog({ ...form, cost: '1.234,5' }, 'USD', NOW).cost).toBe(
      'This amount can be read in two ways. Write it like 1,234.50.',
    );
    expect(validateLog({ ...form, cost: '12.5' }, 'JPY', NOW).cost).toBe(
      'Amounts in JPY have no decimals.',
    );
    expect(validateLog({ ...form, date: '2026-12-03' }, 'USD', NOW).reported_at).toMatch(/future/);
    expect(validateLog({ ...form, date: '' }, 'USD', NOW).reported_at).toBe('Choose a date.');
  });

  it('sends the web body: kind, title, noon UTC, cost, the in-repair status', () => {
    expect(
      logBody(
        'a1',
        { date: '2026-12-02', what: ' Screen ', details: 'dropped', cost: '64', statusId: 's9' },
        'USD',
      ),
    ).toEqual({
      asset_id: 'a1',
      kind: 'repair',
      title: 'Screen',
      reported_at: '2026-12-02T12:00:00.000Z',
      description: 'dropped',
      cost: { amount_minor: 6400, currency: 'USD' },
      set_status_id: 's9',
    });
    expect(logBody('a1', form, 'USD')).toEqual({
      asset_id: 'a1',
      kind: 'repair',
      title: 'Cracked screen',
      reported_at: '2026-12-02T12:00:00.000Z',
    });
  });
});

describe('close a repair', () => {
  it('not before it was reported, not in the future', () => {
    const f = { date: '2026-11-30', resolution: '', cost: '', statusId: '' };
    expect(validateClose(f, 'USD', '2026-12-01T12:00:00.000Z', NOW).completed_at).toMatch(
      /before the repair was reported/,
    );
    expect(validateClose({ ...f, date: '2026-12-02' }, 'USD', '2026-12-01T12:00:00Z', NOW)).toEqual(
      {},
    );
    expect(
      closeBody(
        { date: '2026-12-02', resolution: 'new screen', cost: '80', statusId: 's1' },
        'USD',
      ),
    ).toEqual({
      completed_at: '2026-12-02T12:00:00.000Z',
      resolution_notes: 'new screen',
      cost: { amount_minor: 8000, currency: 'USD' },
      restore_status_id: 's1',
    });
    expect(isOpen({ status: 'in_progress' })).toBe(true);
    expect(isOpen({ status: 'completed' })).toBe(false);
  });

  it('explains refusals', () => {
    expect(
      explainRepairFailure(new ApiError('x', 409, { code: 'asset-already-checked-out' })),
    ).toMatchObject({ title: 'Checked out', conflict: true });
    expect(
      explainRepairFailure(new ApiError('x', 412, { code: 'precondition-failed' })),
    ).toMatchObject({ title: 'This repair was changed', conflict: true });
    expect(explainRepairFailure(new ApiError('x', 403, {})).title).toBe('Not allowed');
    expect(explainRepairFailure(new ApiError('x', 404, {})).body).toMatch(/outside your locations/);
    expect(explainRepairFailure(new NetworkError()).title).toBe('Could not reach the server');
    expect(
      repairFieldErrors(
        new ApiError('x', 422, { errors: [{ pointer: '/cost/currency', message: 'bad' }] }),
      ),
    ).toEqual({ cost: 'bad' });
  });
});
