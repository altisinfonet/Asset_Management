import type { Translator } from '@/i18n/translator';
import type { SessionInfo } from './types';

/**
 * What a device list shows for a session (Security page, an administrator's view of a user):
 * a phone signed in to the mobile app by its name and platform (ED-44), a browser by its user agent.
 */
export function sessionDeviceLabel(
  session: Pick<SessionInfo, 'client' | 'device_name' | 'device_platform' | 'user_agent'>,
  t: Translator['t'],
  fallback: string,
): string {
  if (session.client === 'mobile') {
    const platform = t(`devices.platform.${session.device_platform ?? 'other'}`);
    const name = session.device_name
      ? t('devices.mobile', { name: session.device_name })
      : t('devices.mobileUnnamed');
    return `${name} (${platform})`;
  }
  return session.user_agent ?? fallback;
}
