import { describe, expect, it } from 'vitest';
import { metadata as cancelDeletion } from './account-deletion/cancel/page';
import { metadata as confirmDeletion } from './account-deletion/confirm/page';
import { metadata as confirmReceipt } from './confirm-receipt/page';
import { metadata as invitation } from './invitation/page';
import { metadata as resetPassword } from './reset-password/page';
import { metadata as signupVerify } from './signup/verify/page';

/**
 * Every page opened from a mailed link carries the link's secret in its address (`?token=`). Each one tells the
 * browser to send no `Referer`, so the secret never reaches the API's request log (or any other site).
 */
describe('pages with a secret in the address send no Referer', () => {
  it.each([
    ['/invitation', invitation],
    ['/reset-password', resetPassword],
    ['/signup/verify', signupVerify],
    ['/account-deletion/confirm', confirmDeletion],
    ['/account-deletion/cancel', cancelDeletion],
    ['/confirm-receipt', confirmReceipt],
  ])('%s', (_path, metadata) => {
    expect(metadata.referrer).toBe('no-referrer');
  });
});
