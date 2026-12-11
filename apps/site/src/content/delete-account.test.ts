import { describe, expect, it } from 'vitest';
// The web app's texts of its public /delete-account page: the source this copy follows.
import { accountDeletionMessages } from '../../../web/src/i18n/messages/account-deletion';
import { deleteAccountText } from './delete-account';

describe('Delete your account: the site copy follows the app texts', () => {
  const web: Record<string, string> = accountDeletionMessages.deleteAccountInfo;

  it.each(Object.entries(deleteAccountText))('%s', (key, text) => {
    // the app names the product "Asset Tracker" and the grace period "{days}"; the copy says {product}
    expect(web[key]?.split('Asset Tracker').join('{product}')).toBe(text);
  });

  it('covers every text of the app page except its own mailbox and sign-in link', () => {
    const missing = Object.keys(web).filter(
      (key) => !(key in deleteAccountText) && key !== 'supportEmail' && key !== 'signIn',
    );
    expect(missing).toEqual([]);
  });
});
