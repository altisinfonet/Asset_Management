import { Alert } from 'react-native';
import type { Translator } from '@/i18n';

/**
 * Sign out wipes the retry queue (M3-FLOW-03), so while something in it was not sent (waiting, being sent
 * or failed) the phone asks first and says how many would be lost. With an empty queue it signs out at once.
 */
export function confirmSignOut(i18n: Translator, queued: number, signOut: () => void): void {
  if (queued === 0) {
    signOut();
    return;
  }
  Alert.alert(
    i18n.t('common.signOutUnsent.title'),
    i18n.t('common.signOutUnsent.body', { count: queued }),
    [
      { text: i18n.t('common.cancel'), style: 'cancel' },
      { text: i18n.t('common.signOutUnsent.confirm'), style: 'destructive', onPress: signOut },
    ],
  );
}
