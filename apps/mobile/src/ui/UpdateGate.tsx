import { useEffect, useState } from 'react';
import { Linking, Platform, Text as RNText, StyleSheet, View } from 'react-native';
import {
  appVersionGate,
  loadDismissedVersion,
  saveDismissedVersion,
  useAppUpdate,
} from '@/lib/app-update';
import type { AppVersionGate } from '@/lib/app-version';
import { useI18n } from '@/i18n';
import { APP_LINKS, type AppLinks, IN_EXPO_GO } from '@/lib/config';
import { useOutbox } from '@/lib/outbox-context';
import { fetchCapabilities } from '@/lib/server';
import { useSession } from '@/lib/session';
import type { KeyValueStore } from '@/lib/storage';
import { UpdateRequiredScreen } from '@/screens/UpdateRequiredScreen';
import { Banner, Button } from './kit';
import { useTheme } from './theme';

/** The store page of this platform; null when not published (or not a phone). */
export function storeUrlFor(links: AppLinks, os: string = Platform.OS): string | null {
  if (os === 'ios') return links.storeIos;
  if (os === 'android') return links.storeAndroid;
  return null;
}

/**
 * Puts Update required over the whole app while the server refuses this version (ED-56). The screens
 * underneath stay mounted (and hidden from screen readers), so nothing typed or queued is lost and the
 * app carries on where it was if **Check again** finds the minimum lowered.
 */
export function UpdateGate({
  children,
  gate = appVersionGate,
  links = APP_LINKS,
  inExpoGo = IN_EXPO_GO,
  fetchFn,
}: {
  children: React.ReactNode;
  gate?: AppVersionGate;
  links?: AppLinks;
  inExpoGo?: boolean;
  fetchFn?: typeof fetch;
}) {
  const state = useAppUpdate(gate);
  const { server } = useSession();
  const outbox = useOutbox();
  const waiting = outbox.snapshot.entries.length;
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flex: 1 }}
        importantForAccessibility={state.required ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={state.required}
      >
        {children}
      </View>
      {state.required ? (
        <View style={StyleSheet.absoluteFill}>
          <UpdateRequiredScreen
            state={state}
            waiting={waiting}
            storeUrl={storeUrlFor(links)}
            inExpoGo={inExpoGo}
            onOpenStore={(url) => void Linking.openURL(url).catch(() => undefined)}
            onCheckAgain={async () => {
              if (!server) return;
              const caps = await fetchCapabilities(server.url, {
                appVersion: gate.appVersion,
                ...(fetchFn ? { fetch: fetchFn } : {}),
              });
              if (!caps) return;
              gate.fromCapabilities(caps);
              // Allowed again: what waited goes now.
              if (!gate.snapshot().required) void outbox.drain();
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * "A newer version is available" (ED-56): a gentle banner while the server knows a newer release than
 * this app (and still serves this one). **Not now** hides it for that release on this phone; a newer
 * release shows it again.
 */
export function UpdateAvailableBanner({
  gate = appVersionGate,
  links = APP_LINKS,
  inExpoGo = IN_EXPO_GO,
  store,
}: {
  gate?: AppVersionGate;
  links?: AppLinks;
  inExpoGo?: boolean;
  store?: KeyValueStore;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const state = useAppUpdate(gate);
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void loadDismissedVersion(store).then((v) => {
      if (!cancelled) setDismissed(v);
    });
    return () => {
      cancelled = true;
    };
  }, [store]);
  const latest = state.latestVersion;
  if (!state.available || !latest || dismissed === undefined || dismissed === latest) return null;
  const url = inExpoGo ? null : storeUrlFor(links);
  return (
    <Banner
      tone="info"
      title={i18n.t('app.update.available.title')}
      icon="download"
      testID="update-available"
    >
      <View style={{ gap: 8 }}>
        <RNText style={[t.text.body, t.font.regular, { color: t.colors.info.text }]}>
          {i18n.t(
            !url && inExpoGo ? 'app.update.available.bodyExpoGo' : 'app.update.available.body',
            { latest, current: state.appVersion },
          )}
        </RNText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {url ? (
            <Button
              label={i18n.t('app.update.available.update')}
              size="regular"
              onPress={() => void Linking.openURL(url).catch(() => undefined)}
              testID="update-available-open"
            />
          ) : null}
          <Button
            label={i18n.t('app.update.available.notNow')}
            size="regular"
            variant="ghost"
            onPress={() => {
              setDismissed(latest);
              void saveDismissedVersion(latest, store);
            }}
            accessibilityHint={i18n.t('app.update.available.notNowHint', { latest })}
            testID="update-available-dismiss"
          />
        </View>
      </View>
    </Banner>
  );
}
