import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { t } from '@/i18n';
import { AuthError, type Organisation } from '@/lib/auth-client';
import { APP_LINKS, IS_DEV } from '@/lib/config';
import { useOutbox } from '@/lib/outbox-context';
import { disablePush, enablePush, pushApi, pushState } from '@/lib/push';
import { nativePush, pushSettingChanged } from '@/lib/push-native';
import { useScanTimings } from '@/lib/scan-timings';
import { useSession } from '@/lib/session';
import { secureStore } from '@/lib/storage';
import type { PushSetting } from '@/screens/PushSettingCard';
import { MeScreen } from '@/screens/MeScreen';

export default function MeTab() {
  const session = useSession();
  const outbox = useOutbox();
  const timings = useScanTimings();
  const [organisations, setOrganisations] = useState<Organisation[] | null>(null);
  // The session's functions are new on every render: read the latest one through a ref, so the focus
  // effect below runs once per visit of the tab, not once per render.
  const load = useRef(session.organisations);
  load.current = session.organisations;

  const refresh = useCallback(() => {
    void load.current().then((list) => {
      if (list) setOrganisations(list);
    });
  }, []);
  // M4-TOPS-02: read the person's organisations each time the tab is opened.
  useFocusEffect(refresh);

  // M6-MOBL-03 (ED-95): Notifications on this phone
  const api = session.api;
  const push = useMemo<PushSetting | null>(
    () =>
      api
        ? {
            load: () => pushState(nativePush, pushApi(api)),
            enable: async () => {
              const result = await enablePush(
                nativePush,
                pushApi(api),
                secureStore,
                t('me.push.channel'),
              );
              pushSettingChanged();
              return result;
            },
            disable: async () => {
              await disablePush(pushApi(api), secureStore);
              pushSettingChanged();
            },
            openSettings: () => void Linking.openSettings().catch(() => undefined),
          }
        : null,
    [api],
  );

  return (
    <MeScreen
      me={session.me}
      {...(IS_DEV ? { devServerUrl: session.server.url } : {})}
      scanTimings={timings}
      push={push}
      organisations={organisations}
      queued={outbox.snapshot.entries.length}
      onOpenQueue={() => router.push('/queue')}
      // M6-TOPS-06 (ED-83): Help and support, with Contact support
      onOpenHelp={() => router.push('/help')}
      onRefreshOrganisations={refresh}
      // ED-84: the person's own time zone (PATCH /v1/auth/me)
      onSetTimeZone={(zone) => session.setTimeZone(zone)}
      onSwitchOrganisation={async (slug, mfa) => {
        // ED-59: an action is only ever sent to the organisation it was taken in.
        if (outbox.snapshot.entries.length > 0 || outbox.snapshot.draining) {
          throw new AuthError(
            0,
            'queue-not-empty',
            t('me.switchOrganisation.problems.queueNotEmpty'),
          );
        }
        const result = await session.switchOrganisation(slug, mfa);
        if (result.status === 'switched') router.replace('/home');
        return result;
      }}
      onSignOut={async () => {
        await session.signOut();
        router.replace('/sign-in');
      }}
      // M6-MOBL-02 (ED-80): Delete my account; the public page from app config, else the web app's own
      deleteInfoUrl={
        APP_LINKS.deleteAccount ?? `${session.server.url.replace(/\/+$/, '')}/delete-account`
      }
      accountDeletion={
        session.auth
          ? {
              load: () => session.auth!.deletionPreview(),
              delete: (input) => session.auth!.deleteAccount(input),
              done: () => {
                void session.auth?.endAfterDeletion().then(() => router.replace('/sign-in'));
              },
            }
          : null
      }
    />
  );
}
