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
import { ltrIsolate, useI18n } from '@/i18n';
import { useAppUpdate } from '@/lib/app-update';
import type {
  DeletionPreview,
  DeletionResult,
  Organisation,
  SwitchResult,
} from '@/lib/auth-client';
import { APP_LINKS, type AppLinks } from '@/lib/config';
import { roleLabel } from '@/lib/home';
import { type ScanTiming, summarizeTimings } from '@/lib/scan-timings';
import type { Me } from '@/lib/session';
import { ACCENTS, accentColumns, THEME_PREFERENCES } from '@/lib/theme-preference';
import { confirmSignOut } from '@/ui/confirm-sign-out';
import { Segmented } from '@/ui/controls';
import { Avatar, Badge, Banner, Button, Card, Icon, ListItem, Screen, Text } from '@/ui/kit';
import { useTheme, useThemePreference } from '@/ui/theme';
import { DeleteAccountSheet } from './DeleteAccountSheet';
import { type PushSetting, PushSettingCard } from './PushSettingCard';
import { SwitchOrganisationSheet } from './SwitchOrganisationSheet';
import { TimeZoneSheet, timeZoneSummary } from './TimeZoneSheet';

/**
 * "Me" (navigation map, redesigned in 0.3.6): who, which organisation, the scan-to-result
 * times of this sign-in (M3-SCAN-01), the Appearance of the app on this phone (System / Light / Dark
 * and the accent colour, ED-55; applied at once, kept on the phone), About (the app version and whether
 * a newer one is out, the privacy policy and support pages from app config; ED-56, M3-QA-02) and sign
 * out (which asks first while actions are not yet sent). No server choice: the address is built in (plan decision 32); a development run shows it. Switch organisation (M4-TOPS-02, ED-59) on the Organisation row, only for an email
 * with sign-ins in several organisations; it opens a bottom sheet over Me (2026-12-04). Delete my account
 * (M6-MOBL-02, ED-80; App Store 5.1.1(v)) is its own row above Sign out, a bottom sheet too; About links the
 * public page on account deletion. Time zone (ED-84) on the Organisation card: how times are shown to this person
 * ("Same as the organisation" or a zone of their own), saved on the server. Notifications on this phone (M6-MOBL-03,
 * ED-95) below the Organisation card: off by default, the permission asked only when turned on.
 */
export function MeScreen({
  me,
  devServerUrl,
  scanTimings = [],
  onSignOut,
  links = APP_LINKS,
  openLink = (url: string) => void Linking.openURL(url).catch(() => undefined),
  organisations = null,
  queued = 0,
  onSwitchOrganisation,
  onOpenQueue = () => undefined,
  onRefreshOrganisations = () => undefined,
  accountDeletion = null,
  deleteInfoUrl = null,
  onOpenHelp,
  onSetTimeZone,
  push = null,
}: {
  /** M6-MOBL-03 (ED-95): Notifications on this phone; without it (or on a server without push) not shown. */
  push?: PushSetting | null;
  /** ED-84: saves the person's own time zone (null = the organisation's); without it the row only shows it. */
  onSetTimeZone?: (zone: string | null) => Promise<void>;
  /** M6-TOPS-06 (ED-83): opens Help and support (the in-app screen); without it the row links `links.support`. */
  onOpenHelp?: () => void;
  me: Me | null;
  /** Development runs only (Expo Go, development builds): the server address, read-only. */
  devServerUrl?: string | null;
  scanTimings?: readonly ScanTiming[];
  onSignOut: () => Promise<void>;
  links?: AppLinks;
  openLink?: (url: string) => void;
  /** M4-TOPS-02 (ED-59): the organisations of this email (current first); Switch only with two or more. */
  organisations?: Organisation[] | null;
  /** Actions in the retry queue: a switch waits until they are sent, and Sign out asks first. */
  queued?: number;
  onSwitchOrganisation?: (
    slug: string,
    mfa?: { method: 'totp' | 'recovery_code'; code: string },
  ) => Promise<SwitchResult>;
  onOpenQueue?: () => void;
  onRefreshOrganisations?: () => void;
  /** M6-MOBL-02 (ED-80): Delete my account (needs a connection; never queued). */
  accountDeletion?: {
    load: () => Promise<DeletionPreview>;
    delete: (input: {
      password: string;
      totpCode?: string;
      allOrganisations: boolean;
    }) => Promise<DeletionResult>;
    /** After the result was read: the phone signs out. */
    done: () => void;
  } | null;
  /** The public page on account deletion (app config, or the web app's `/delete-account`). */
  deleteInfoUrl?: string | null;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const update = useAppUpdate();
  const appearance = useThemePreference();
  const [busy, setBusy] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  // Each opening starts a fresh sheet (from the list); it still slides away when closed.
  const [switchKey, setSwitchKey] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteKey, setDeleteKey] = useState(0);
  const [zoneOpen, setZoneOpen] = useState(false);
  const organisationZone = me?.tenant.time_zone ?? 'UTC';
  const ownZone = me?.user.timezone ?? null;
  const canSwitch = !!onSwitchOrganisation && (organisations?.length ?? 0) > 1;
  const screenSize = useWindowDimensions();
  const columns = accentColumns(screenSize.width, screenSize.fontScale);
  const name = me?.user.display_name ?? i18n.t('me.signedIn');
  return (
    <Screen testID="me-screen">
      <Text variant="heading">{i18n.t('me.title')}</Text>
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
            {ltrIsolate(me.user.email)}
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
          title={i18n.t('me.organisation.title')}
          subtitle={organisationSubtitle(me)}
          icon="briefcase"
          iconColor={t.colors.violet.text}
          {...(canSwitch
            ? {
                trailing: i18n.t('me.organisation.switch'),
                onPress: () => {
                  setSwitchKey((k) => k + 1);
                  setSwitchOpen(true);
                },
                accessibilityHint: i18n.t('me.organisation.switchHint'),
              }
            : {})}
          testID="me-organisation"
        />
        <ListItem
          title={i18n.t('me.timeZone.title')}
          subtitle={me ? timeZoneSummary(ownZone, organisationZone) : null}
          icon="globe"
          iconColor={t.colors.info.text}
          {...(onSetTimeZone && me
            ? {
                trailing: i18n.t('common.change'),
                onPress: () => setZoneOpen(true),
                accessibilityHint: i18n.t('me.timeZone.openHint'),
              }
            : {})}
          testID="me-time-zone"
        />
        {devServerUrl ? (
          <ListItem
            title={i18n.t('me.devServer')}
            subtitle={devServerUrl}
            mono
            icon="server"
            iconColor={t.colors.info.text}
            testID="me-dev-server"
          />
        ) : null}
        <ListItem
          title={i18n.t('me.twoStep.title')}
          subtitle={me?.user.mfa_enabled ? i18n.t('me.twoStep.on') : i18n.t('me.twoStep.off')}
          icon="shield"
          iconColor={t.colors.success.text}
        />
        <ListItem
          title={i18n.t('me.scanTimings.title')}
          subtitle={summarizeTimings(scanTimings) ?? i18n.t('me.scanTimings.none')}
          icon="clock"
          iconColor={t.colors.warning.text}
          last
          testID="scan-timings"
        />
      </Card>

      {push ? <PushSettingCard setting={push} /> : null}

      {onSetTimeZone && me ? (
        <TimeZoneSheet
          visible={zoneOpen}
          own={ownZone}
          organisation={organisationZone}
          onSave={onSetTimeZone}
          onClose={() => setZoneOpen(false)}
        />
      ) : null}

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
            {i18n.t('me.appearance.title')}
          </Text>
          <Segmented
            label={i18n.t('me.appearance.theme')}
            options={THEME_PREFERENCES.map((o) => ({ value: o.value, label: o.label }))}
            value={appearance.preference}
            onChange={appearance.setPreference}
            testID="theme"
          />
          <View style={{ gap: t.space[2] }}>
            <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>
              {i18n.t('me.appearance.accent')}
            </RNText>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={i18n.t('me.appearance.accent')}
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
              {i18n.t('me.appearance.note')}
            </Text>
          </View>
        </Card>
      ) : null}

      <Card style={{ paddingVertical: t.space[1] }}>
        <ListItem
          title={i18n.t('me.about.version')}
          subtitle={update.appVersion}
          mono
          icon="smartphone"
          iconColor={t.colors.primary.text}
          badge={
            update.required
              ? { label: i18n.t('me.about.updateRequired'), tone: 'danger' }
              : update.available && update.latestVersion
                ? {
                    label: i18n.t('me.about.available', { version: update.latestVersion }),
                    tone: 'info',
                  }
                : null
          }
          testID="about-version"
        />
        <ListItem
          title={i18n.t('me.about.privacy.title')}
          subtitle={links.privacy ? null : i18n.t('me.about.privacy.notPublished')}
          icon="lock"
          iconColor={t.colors.violet.text}
          {...(links.privacy
            ? {
                onPress: () => openLink(links.privacy!),
                accessibilityHint: i18n.t('me.about.privacy.hint'),
              }
            : {})}
          testID="about-privacy"
        />
        <ListItem
          title={i18n.t('me.about.help.title')}
          subtitle={
            onOpenHelp
              ? i18n.t('me.about.help.contactTeam')
              : links.support
                ? null
                : i18n.t('me.about.help.askAdministrator')
          }
          icon="life-buoy"
          iconColor={t.colors.info.text}
          {...(onOpenHelp
            ? { onPress: onOpenHelp, accessibilityHint: i18n.t('me.about.help.openHint') }
            : links.support
              ? {
                  onPress: () => openLink(links.support!),
                  accessibilityHint: i18n.t('me.about.help.openBrowserHint'),
                }
              : {})}
          testID="about-support"
        />
        <ListItem
          title={i18n.t('me.about.deleteInfo.title')}
          subtitle={deleteInfoUrl ? i18n.t('me.about.deleteInfo.subtitle') : null}
          icon="info"
          iconColor={t.colors.info.text}
          {...(deleteInfoUrl
            ? {
                onPress: () => openLink(deleteInfoUrl),
                accessibilityHint: i18n.t('me.about.deleteInfo.hint'),
              }
            : {})}
          last
          testID="about-delete-info"
        />
      </Card>

      {accountDeletion ? (
        <Card style={{ paddingVertical: t.space[1] }}>
          <ListItem
            title={i18n.t('me.deleteAccount.title')}
            subtitle={i18n.t('me.deleteAccount.subtitle', {
              organisation: me?.tenant.name ?? i18n.t('me.thisOrganisation'),
            })}
            icon="user-x"
            iconColor={t.colors.danger.text}
            onPress={() => {
              setDeleteKey((k) => k + 1);
              setDeleteOpen(true);
            }}
            accessibilityHint={i18n.t('me.deleteAccount.openHint')}
            last
            testID="me-delete-account"
          />
        </Card>
      ) : null}
      {accountDeletion ? (
        <DeleteAccountSheet
          key={`delete-${deleteKey}`}
          visible={deleteOpen}
          email={me?.user.email ?? ''}
          organisation={me?.tenant.name ?? ''}
          queued={queued}
          load={accountDeletion.load}
          onDelete={accountDeletion.delete}
          onDone={() => {
            setDeleteOpen(false);
            accountDeletion.done();
          }}
          onOpenQueue={onOpenQueue}
          onOpenInfo={deleteInfoUrl ? () => openLink(deleteInfoUrl) : null}
          onClose={() => setDeleteOpen(false)}
        />
      ) : null}

      <Banner tone="info">{i18n.t('me.lostPhone')}</Banner>
      <Button
        label={i18n.t('common.signOut')}
        variant="secondary"
        icon="log-out"
        loading={busy}
        onPress={() =>
          confirmSignOut(i18n, queued, () => {
            setBusy(true);
            void onSignOut().finally(() => setBusy(false));
          })
        }
        testID="sign-out"
      />
    </Screen>
  );
}

/** `items` in rows of `size`. */
function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) rows.push(items.slice(i, i + size));
  return rows;
}

/**
 * [ORG-INTL] ED-86: the organisation's name and its country (`Acme School · India`); the country's name in the
 * phone's language where the JavaScript engine has `Intl.DisplayNames`, else its ISO code.
 */
export function organisationSubtitle(me: Me | null | undefined): string | null {
  if (!me) return null;
  const country = me.tenant.country;
  if (!country) return me.tenant.name;
  let name = country;
  try {
    name = new Intl.DisplayNames(undefined, { type: 'region' }).of(country) ?? country;
  } catch {
    name = country;
  }
  return `${me.tenant.name} · ${name}`;
}
