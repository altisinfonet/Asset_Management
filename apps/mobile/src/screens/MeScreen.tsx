import { tokens } from '@assettracker/ui-tokens';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import {
  Linking,
  Pressable,
  Text as RNText,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useAppUpdate } from '@/lib/app-update';
import type { Organisation, SwitchResult } from '@/lib/auth-client';
import { APP_LINKS, type AppLinks } from '@/lib/config';
import { roleLabel } from '@/lib/home';
import { type ScanTiming, summarizeTimings } from '@/lib/scan-timings';
import type { Me } from '@/lib/session';
import type { StoredServer } from '@/lib/storage';
import { ACCENTS, accentColumns, THEME_PREFERENCES } from '@/lib/theme-preference';
import { Segmented } from '@/ui/controls';
import { Avatar, Badge, Banner, Button, Card, Icon, ListItem, Screen, Text } from '@/ui/kit';
import { useTheme, useThemePreference } from '@/ui/theme';
import { SwitchOrganisationSheet } from './SwitchOrganisationSheet';

/**
 * "Me" (navigation map, redesigned in 0.3.6): who, which organisation and server, the scan-to-result
 * times of this sign-in (M3-SCAN-01), the Appearance of the app on this phone (System / Light / Dark
 * and the accent colour, ED-55; applied at once, kept on the phone), About (the app version and whether
 * a newer one is out, the privacy policy and support pages from app config; ED-56, M3-QA-02), sign out
 * and change server. Switch organisation (M4-TOPS-02, ED-59) on the Organisation row, only for an email
 * with sign-ins in several organisations; it opens a bottom sheet over Me (2026-12-04).
 */
export function MeScreen({
  me,
  server,
  scanTimings = [],
  onSignOut,
  onChangeServer,
  links = APP_LINKS,
  openLink = (url: string) => void Linking.openURL(url).catch(() => undefined),
  organisations = null,
  queued = 0,
  onSwitchOrganisation,
  onOpenQueue = () => undefined,
  onRefreshOrganisations = () => undefined,
}: {
  me: Me | null;
  server: StoredServer | null;
  scanTimings?: readonly ScanTiming[];
  onSignOut: () => Promise<void>;
  onChangeServer: () => Promise<void>;
  links?: AppLinks;
  openLink?: (url: string) => void;
  /** M4-TOPS-02 (ED-59): the organisations of this email (current first); Switch only with two or more. */
  organisations?: Organisation[] | null;
  /** Actions in the retry queue: a switch waits until they are sent. */
  queued?: number;
  onSwitchOrganisation?: (
    slug: string,
    mfa?: { method: 'totp' | 'recovery_code'; code: string },
  ) => Promise<SwitchResult>;
  onOpenQueue?: () => void;
  onRefreshOrganisations?: () => void;
}) {
  const t = useTheme();
  const update = useAppUpdate();
  const appearance = useThemePreference();
  const [busy, setBusy] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  // Each opening starts a fresh sheet (from the list); it still slides away when closed.
  const [switchKey, setSwitchKey] = useState(0);
  const canSwitch = !!onSwitchOrganisation && (organisations?.length ?? 0) > 1;
  const screenSize = useWindowDimensions();
  const columns = accentColumns(screenSize.width, screenSize.fontScale);
  const name = me?.user.display_name ?? 'Signed in';
  return (
    <Screen testID="me-screen">
      <Text variant="heading">Me</Text>
      <View
        accessible
        accessibilityLabel={[name, me?.user.email].filter(Boolean).join(', ')}
        style={{ alignItems: 'center', gap: t.space[1] }}
      >
        <Avatar name={me?.user.display_name} size={84} ring />
        <Text variant="title" style={{ marginTop: t.space[2], textAlign: 'center' }}>
          {name}
        </Text>
        {me?.user.email ? (
          <Text muted variant="caption" style={{ textAlign: 'center' }}>
            {me.user.email}
          </Text>
        ) : null}
        {me ? (
          <View style={{ marginTop: t.space[1] }}>
            <Badge label={roleLabel(me.permissions)} tone="primary" />
          </View>
        ) : null}
      </View>
      <Card style={{ paddingVertical: t.space[1] }}>
        <ListItem
          title="Organisation"
          subtitle={me?.tenant.name ?? null}
          icon="briefcase"
          iconColor={t.colors.violet.text}
          {...(canSwitch
            ? {
                trailing: 'Switch',
                onPress: () => {
                  setSwitchKey((k) => k + 1);
                  setSwitchOpen(true);
                },
                accessibilityHint: 'Opens your other organisations',
              }
            : {})}
          testID="me-organisation"
        />
        <ListItem
          title="Server"
          subtitle={
            server
              ? `${server.url}${server.serverVersion ? ` (v${server.serverVersion})` : ''}`
              : null
          }
          mono
          icon="server"
          iconColor={t.colors.info.text}
        />
        <ListItem
          title="Two-step sign-in"
          subtitle={me?.user.mfa_enabled ? 'On' : 'Off (turn it on in the web app)'}
          icon="shield"
          iconColor={t.colors.success.text}
        />
        <ListItem
          title="Scan timings"
          subtitle={summarizeTimings(scanTimings) ?? 'No scans yet'}
          icon="clock"
          iconColor={t.colors.warning.text}
          last
          testID="scan-timings"
        />
      </Card>

      {canSwitch && organisations && onSwitchOrganisation ? (
        <SwitchOrganisationSheet
          key={switchKey}
          visible={switchOpen}
          organisations={organisations}
          queued={queued}
          onSwitch={onSwitchOrganisation}
          onOpenQueue={onOpenQueue}
          onRefresh={onRefreshOrganisations}
          onClose={() => setSwitchOpen(false)}
        />
      ) : null}

      {appearance ? (
        <Card style={{ gap: t.space[4] }}>
          <Text variant="title" style={{ fontSize: 16 }}>
            Appearance
          </Text>
          <Segmented
            label="Theme"
            options={THEME_PREFERENCES.map((o) => ({ value: o.value, label: o.label }))}
            value={appearance.preference}
            onChange={appearance.setPreference}
            testID="theme"
          />
          <View style={{ gap: t.space[2] }}>
            <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>
              Accent colour
            </RNText>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel="Accent colour"
              testID="accent-grid"
              style={{ gap: t.space[2] }}
            >
              {/* Full rows of equal tiles: 4 x 2, or 2 x 4 on a narrow phone or with large text. */}
              {chunk(ACCENTS, columns).map((row, r) => (
                <View
                  key={r}
                  testID={`accent-row-${r}`}
                  style={{ flexDirection: 'row', gap: t.space[2] }}
                >
                  {row.map((a) => {
                    const selected = a.value === appearance.accent;
                    const brand = tokens.mobile.accents[a.value][t.scheme].brand;
                    return (
                      <Pressable
                        key={a.value}
                        accessibilityRole="radio"
                        accessibilityLabel={a.label}
                        accessibilityState={{ checked: selected, selected }}
                        onPress={() => appearance.setAccent(a.value)}
                        testID={`accent-${a.value}`}
                        style={({ pressed }) => ({
                          minHeight: 72,
                          // Equal tiles: every tile takes the same share of its full row.
                          flex: 1,
                          flexBasis: 0,
                          paddingHorizontal: 2,
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: t.space[1],
                          borderRadius: t.radius.tile,
                          borderWidth: selected ? 2 : 1,
                          borderColor: selected ? t.colors.text : t.colors.border,
                          opacity: pressed ? 0.8 : 1,
                        })}
                      >
                        <View
                          style={{
                            width: 32,
                            aspectRatio: 1,
                            borderRadius: 16,
                            overflow: 'hidden',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: brand.start,
                          }}
                        >
                          <LinearGradient
                            colors={[brand.start, brand.end]}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={StyleSheet.absoluteFill}
                            pointerEvents="none"
                          />
                          {selected ? <Icon name="check" size={18} color={brand.on} /> : null}
                        </View>
                        <RNText
                          numberOfLines={2}
                          style={[
                            selected ? t.font.semibold : t.font.medium,
                            {
                              color: t.colors.text,
                              fontSize: 12,
                              lineHeight: 16,
                              textAlign: 'center',
                            },
                          ]}
                        >
                          {a.label}
                        </RNText>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
            <Text muted variant="caption">
              Kept on this phone. Status colours stay the same.
            </Text>
          </View>
        </Card>
      ) : null}

      <Card style={{ paddingVertical: t.space[1] }}>
        <ListItem
          title="App version"
          subtitle={update.appVersion}
          mono
          icon="smartphone"
          iconColor={t.colors.primary.text}
          badge={
            update.required
              ? { label: 'Update required', tone: 'danger' }
              : update.available && update.latestVersion
                ? { label: `${update.latestVersion} available`, tone: 'info' }
                : null
          }
          testID="about-version"
        />
        <ListItem
          title="Privacy policy"
          subtitle={links.privacy ? null : 'Not published yet'}
          icon="lock"
          iconColor={t.colors.violet.text}
          {...(links.privacy
            ? {
                onPress: () => openLink(links.privacy!),
                accessibilityHint: 'Opens the privacy policy in the browser',
              }
            : {})}
          testID="about-privacy"
        />
        <ListItem
          title="Help and support"
          subtitle={links.support ? null : "Ask your organisation's administrator"}
          icon="life-buoy"
          iconColor={t.colors.info.text}
          {...(links.support
            ? {
                onPress: () => openLink(links.support!),
                accessibilityHint: 'Opens the support page in the browser',
              }
            : {})}
          last
          testID="about-support"
        />
      </Card>

      <Banner tone="info">
        This phone is listed under Security in the web app, where it can also be signed out.
      </Banner>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[3] }}>
        <View style={{ flexGrow: 1, flexBasis: 140 }}>
          <Button
            label="Sign out"
            variant="secondary"
            icon="log-out"
            loading={busy}
            onPress={() => {
              setBusy(true);
              void onSignOut().finally(() => setBusy(false));
            }}
            testID="sign-out"
          />
        </View>
        <View style={{ flexGrow: 1, flexBasis: 140 }}>
          <Button
            label="Use another server"
            variant="ghost"
            onPress={() => void onChangeServer()}
            accessibilityHint="Signs out and goes back to the server address"
            testID="change-server"
          />
        </View>
      </View>
    </Screen>
  );
}

/** `items` in rows of `size`. */
function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}
