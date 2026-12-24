import { describe, expect, it } from 'vitest';
import type { CustodySettings } from '@/lib/loaners/api';
import type { ReceiptConfirmation } from './receipt';
import { asksConfirmation, receiptView } from './receipt';

const settings = (mode: 'off' | 'categories' | 'always', ids: string[] = []): CustodySettings => ({
  default_expected_return_days: null,
  loan_reminder_days: 2,
  receiver_confirmation: { mode, category_ids: ids },
});

describe('asksConfirmation', () => {
  it('asks nobody when the setting is off or unknown', () => {
    expect(asksConfirmation(settings('off', ['c1']), 'c1')).toBe(false);
    expect(asksConfirmation(undefined, 'c1')).toBe(false);
  });
  it('asks for the listed categories only', () => {
    expect(asksConfirmation(settings('categories', ['c1']), 'c1')).toBe(true);
    expect(asksConfirmation(settings('categories', ['c1']), 'c2')).toBe(false);
    expect(asksConfirmation(settings('categories', ['c1']), null)).toBe(false);
  });
  it('asks always', () => {
    expect(asksConfirmation(settings('always'), 'c2')).toBe(true);
    expect(asksConfirmation(settings('always'), null)).toBe(true);
  });
});

describe('receiptView', () => {
  const view = (state: ReceiptConfirmation['state'], sorted_at: string | null = null) =>
    receiptView({ state, sorted_at } as ReceiptConfirmation);
  it('names each state', () => {
    expect(view('pending')).toBe('waiting');
    expect(view('accepted')).toBe('confirmed');
    expect(view('declined')).toBe('reported');
    expect(view('declined', '2026-12-23T10:00:00Z')).toBe('sorted');
  });
});
