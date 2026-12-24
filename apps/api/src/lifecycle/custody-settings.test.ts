import { describe, expect, it } from 'vitest';
import {
  type CustodySettings,
  DEFAULT_CUSTODY_SETTINGS,
  asksConfirmation,
  parseCustodySettings,
} from './custody-settings.js';

const laptops = '0197a000-0000-7000-8000-000000000001';
const chairs = '0197a000-0000-7000-8000-000000000002';

const withMode = (mode: 'off' | 'categories' | 'always'): CustodySettings => ({
  ...DEFAULT_CUSTODY_SETTINGS,
  receiver_confirmation: { mode, category_ids: [laptops] },
});

describe('asksConfirmation (ED-109)', () => {
  it('always asks, off never asks, categories asks for the listed ones only', () => {
    for (const category of [laptops, chairs, null]) {
      expect(asksConfirmation(withMode('always'), category)).toBe(true);
      expect(asksConfirmation(withMode('off'), category)).toBe(false);
    }
    expect(asksConfirmation(withMode('categories'), laptops)).toBe(true);
    expect(asksConfirmation(withMode('categories'), chairs)).toBe(false);
    expect(asksConfirmation(withMode('categories'), null)).toBe(false);
  });
});

describe('parseCustodySettings', () => {
  const off = { mode: 'off', category_ids: [] };

  it('defaults for an empty or unusable value', () => {
    for (const raw of [undefined, null, 'x', {}]) {
      expect(parseCustodySettings(raw)).toEqual({
        default_expected_return_days: null,
        loan_reminder_days: 2,
        receiver_confirmation: off,
      });
    }
  });

  it('ignores a key written by a later release', () => {
    expect(parseCustodySettings({ loan_reminder_days: 5, future_key: 1 })).toMatchObject({
      loan_reminder_days: 5,
    });
    expect(
      parseCustodySettings({
        receiver_confirmation: { mode: 'always', category_ids: [], future_key: 1 },
      }).receiver_confirmation,
    ).toEqual({ mode: 'always', category_ids: [] });
  });

  it('reads each member on its own: a bad one falls back without resetting the others', () => {
    expect(
      parseCustodySettings({ loan_reminder_days: 5, receiver_confirmation: { mode: 'nope' } }),
    ).toEqual({
      default_expected_return_days: null,
      loan_reminder_days: 5,
      receiver_confirmation: off,
    });
    expect(
      parseCustodySettings({
        default_expected_return_days: 9,
        loan_reminder_days: 'soon',
        receiver_confirmation: { mode: 'categories', category_ids: [laptops] },
      }),
    ).toEqual({
      default_expected_return_days: 9,
      loan_reminder_days: 2,
      receiver_confirmation: { mode: 'categories', category_ids: [laptops] },
    });
  });
});
