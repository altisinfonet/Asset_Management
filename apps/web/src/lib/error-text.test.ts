import { ApiError } from '@axemtra/api-client';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n';
import { toUiError } from './api';
import { uiErrorText, usageSummary } from './error-text';

const { t } = createTranslator();

describe('uiErrorText', () => {
  it('lists the counts of a 409 usage, singular and plural, dropping zeros', () => {
    const error = toUiError(
      new ApiError('x', 409, {
        code: 'conflict',
        detail: 'Category is in use (assets: 12, models: 1) and cannot be deleted.',
        usage: { assets: 12, models: 1, custom_fields: 0 },
      }),
    );
    expect(error.usage).toEqual({ assets: 12, models: 1 });
    expect(usageSummary(t, error.usage)).toBe('12 assets, 1 model');
    expect(uiErrorText(t, error)).toBe(
      'Still in use by 12 assets, 1 model. Move or archive those first.',
    );
  });

  it('0.8.3: a payment refused for the location says why by its reason, in the chosen language', () => {
    const card = toUiError(
      new ApiError('x', 409, {
        code: 'payment-location-mismatch',
        detail: 'English detail from the API.',
        reason: 'card_issued_in_india',
        currency: 'USD',
      }),
    );
    expect(card.locationRefusal).toBe('card_issued_in_india');
    expect(uiErrorText(t, card)).toBe(t('plan.location.refusedCard'));
    const located = toUiError(
      new ApiError('x', 409, { code: 'payment-location-mismatch', reason: 'located_in_india' }),
    );
    expect(uiErrorText(t, located)).toBe(t('plan.location.refusedLocated'));
    // a reason this client does not know: the general sentence
    const other = toUiError(new ApiError('x', 409, { code: 'payment-location-mismatch' }));
    expect(uiErrorText(t, other)).toBe(t('plan.location.refusedLocated'));
  });

  it('keeps an unknown usage key readable and falls back to detail, then to the status text', () => {
    expect(usageSummary(t, { widgets: 2 })).toBe('widgets: 2');
    const withDetail = toUiError(
      new ApiError('x', 409, { code: 'conflict', detail: 'Tag taken.' }),
    );
    expect(uiErrorText(t, withDetail)).toBe('Tag taken.');
    const bare = toUiError(new ApiError('x', 409, { code: 'conflict' }));
    expect(uiErrorText(t, bare)).toBe(t('error.conflict'));
  });

  it('says which accessories still hold an asset (409 of dispose and archive)', () => {
    const error = toUiError(
      new ApiError('x', 409, {
        code: 'conflict',
        detail: '3 accessory unit(s) in 2 open assignment(s) are checked out to this asset.',
        usage: { accessory_assignments: 2, units: 3 },
      }),
    );
    expect(uiErrorText(t, error)).toBe(
      '3 accessory units are still checked out to this asset. Check them in on the Stock page first.',
    );
    const one = toUiError(
      new ApiError('x', 409, { code: 'conflict', usage: { accessory_assignments: 1, units: 1 } }),
    );
    expect(uiErrorText(t, one)).toBe(
      '1 accessory unit is still checked out to this asset. Check it in on the Stock page first.',
    );
  });
});

describe('storageSize in Bengali (ED-106)', () => {
  it('keeps Latin digits', async () => {
    const { storageSize } = await import('./error-text');
    for (const bytes of [512, 1536, 5 * 1024 ** 2, 1.5 * 1024 ** 3]) {
      expect(storageSize(bytes, 'bn-IN')).not.toMatch(/[০-৯]/);
    }
  });
});
