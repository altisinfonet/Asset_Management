import type { TypedClient } from '@assettracker/api-client';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { IN_EXPO_GO } from './config';
import {
  ANDROID_CHANNEL,
  type PushNative,
  pushApi,
  pushWanted,
  refreshPush,
  routeForPush,
} from './push';
import { type KeyValueStore, secureStore } from './storage';

type NotificationsModule = typeof import('expo-notifications');

let loaded: Promise<NotificationsModule> | null = null;
/** expo-notifications, loaded on first use (in Expo Go merely importing it logs a warning). */
function notifications(): Promise<NotificationsModule> {
  loaded ??= import('expo-notifications').then((N) => {
    // a notification that arrives while the app is open shows as a banner too
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    return N;
  });
  return loaded;
}

/** The EAS project id of this build (`extra.eas.projectId`, set by `eas init`); null without an Expo account. */
export function easProjectId(
  expoConfig: unknown = Constants.expoConfig,
  easConfig: unknown = (Constants as { easConfig?: unknown }).easConfig,
): string | null {
  const fromExtra = (expoConfig as { extra?: { eas?: { projectId?: unknown } } } | null)?.extra?.eas
    ?.projectId;
  const fromEas = (easConfig as { projectId?: unknown } | null)?.projectId;
  const id =
    typeof fromExtra === 'string' ? fromExtra : typeof fromEas === 'string' ? fromEas : null;
  return id && id.length > 0 ? id : null;
}

const changeListeners = new Set<() => void>();
/** The Me screen turned the setting on or off: the signed-in area installs (or drops) the tap handler. */
export function pushSettingChanged(): void {
  for (const l of changeListeners) l();
}

/** The real {@link PushNative} of this phone. */
export const nativePush: PushNative = {
  platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other',
  inExpoGo: IN_EXPO_GO,
  projectId: easProjectId(),
  async getPermission() {
    const p = await (await notifications()).getPermissionsAsync();
    return { granted: p.granted, canAskAgain: p.canAskAgain };
  },
  async requestPermission() {
    const p = await (await notifications()).requestPermissionsAsync();
    return { granted: p.granted, canAskAgain: p.canAskAgain };
  },
  async ensureChannel(name) {
    const N = await notifications();
    await N.setNotificationChannelAsync(ANDROID_CHANNEL, {
      name,
      importance: N.AndroidImportance.DEFAULT,
    });
  },
  async getToken(projectId) {
    return (await (await notifications()).getExpoPushTokenAsync({ projectId })).data;
  },
};

/**
 * Mounted once in the signed-in area: while the person has phone notifications on, the token is registered again on
 * each start (silently), and a tapped notification opens what it is about (the asset card, else Home), also one that
 * started the app. Does nothing (and never loads expo-notifications) while the setting is off.
 */
export function usePushNotifications(
  api: TypedClient | null,
  native: PushNative = nativePush,
  store: KeyValueStore = secureStore,
): void {
  const apiRef = useRef(api);
  apiRef.current = api;
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const bump = () => setGeneration((g) => g + 1);
    changeListeners.add(bump);
    return () => {
      changeListeners.delete(bump);
    };
  }, []);
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    let remove: (() => void) | null = null;
    void (async () => {
      if (!(await pushWanted(store))) return;
      await refreshPush(native, pushApi(api), store, t('me.push.channel'));
      if (cancelled || !(await pushWanted(store))) return;
      const N = await notifications();
      const open = async (data: unknown) => {
        const current = apiRef.current;
        const route = await routeForPush(data, async (id) => {
          if (!current) return null;
          const { data: asset } = await current.GET('/v1/assets/{id}', {
            params: { path: { id } },
          });
          return (asset as { label_code?: string | null } | undefined)?.label_code ?? null;
        });
        router.push(route as never);
      };
      const sub = N.addNotificationResponseReceivedListener((response) => {
        void open(response.notification.request.content.data);
      });
      remove = () => sub.remove();
      const last = await N.getLastNotificationResponseAsync();
      if (last && !cancelled) {
        N.clearLastNotificationResponse();
        void open(last.notification.request.content.data);
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [api, native, store, generation]);
}
