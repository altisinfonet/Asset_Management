import { TIME_ZONES, timeZoneLabel } from '@assettracker/schemas';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  Text as RNText,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { i18n as translator, useI18n } from '@/i18n';
import { alpha, Banner, Icon, Text, TextField } from '@/ui/kit';
import { useReducedMotion } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';
import { SHEET_MAX_HEIGHT } from './SwitchOrganisationSheet';

/** The most zones listed at once (the search narrows the rest). */
export const ZONES_SHOWN = 60;
/** The smallest tap target in the sheet (dp). */
const TARGET = 48;

/** The zones whose name or offset label contains every word of `query`, as `(UTC+05:30) Asia/Kolkata`. */
export function matchZones(
  query: string,
  at: Date = new Date(),
): Array<{ zone: string; label: string }> {
  const words = query.trim().toLowerCase().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const out: Array<{ zone: string; label: string }> = [];
  for (const zone of TIME_ZONES) {
    const label = timeZoneLabel(zone, at);
    const hay = `${label} ${zone.replace(/_/g, ' ')}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) out.push({ zone, label });
  }
  return out;
}

/** The subtitle of the Time zone row: the person's own zone, or "Same as the organisation (…)". */
export function timeZoneSummary(own: string | null | undefined, organisation: string): string {
  return own
    ? timeZoneLabel(own)
    : translator().t('me.timeZone.sameAsOrganisation', { zone: organisation });
}

/**
 * Time zone on Me (ED-84): the zone the phone shows times in for this person. "Same as the organisation" (stored as
 * null) or one zone of the shared list, found by searching its name or offset. Saved on the server
 * (`PATCH /v1/auth/me`), so the web and the mails to the person use it too. A bottom sheet like Switch organisation.
 */
export function TimeZoneSheet({
  visible,
  own,
  organisation,
  onSave,
  onClose,
}: {
  visible: boolean;
  /** The person's own zone (`user.timezone`), null = the organisation's. */
  own: string | null;
  /** The organisation's zone (`tenant.time_zone`). */
  organisation: string;
  /** Saves the choice (null = the organisation's); rejects with a message to show. */
  onSave: (zone: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = useMemo(() => matchZones(query), [query]);

  const choose = (zone: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    onSave(zone)
      .then(() => {
        setQuery('');
        onClose();
      })
      .catch((err: unknown) =>
        setError(
          err instanceof Error && err.message ? err.message : i18n.t('me.timeZone.saveFailed'),
        ),
      )
      .finally(() => setBusy(false));
  };

  const row = (key: string, label: string, selected: boolean, zone: string | null) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, selected, disabled: busy }}
      disabled={busy}
      onPress={() => choose(zone)}
      testID={`tz-option-${zone ?? 'organisation'}`}
      style={({ pressed }) => ({
        minHeight: TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        paddingHorizontal: t.space[2],
        borderRadius: t.radius.button,
        backgroundColor: selected ? t.colors.sunken : 'transparent',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <RNText
        style={[
          t.text.body,
          selected ? t.font.semibold : t.font.medium,
          { flex: 1, color: t.colors.text },
        ]}
      >
        {label}
      </RNText>
      {selected ? <Icon name="check" size={18} color={t.colors.text} /> : null}
    </Pressable>
  );

  return (
    <Modal
      transparent
      visible={visible}
      animationType={reduced ? 'none' : 'slide'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      testID="tz-sheet-modal"
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          accessibilityViewIsModal
          style={{ flex: 1, justifyContent: 'flex-end' }}
          testID="tz-sheet"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t('me.close')}
            accessibilityHint={i18n.t('me.timeZone.closeHint')}
            onPress={onClose}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: alpha(t.colors.scrim, 0.6),
            }}
            testID="tz-backdrop"
          />
          <View
            style={{
              maxHeight: Math.round(screen.height * SHEET_MAX_HEIGHT),
              backgroundColor: t.colors.surface,
              borderTopLeftRadius: t.radius.sheet,
              borderTopRightRadius: t.radius.sheet,
              borderTopWidth: 1,
              borderColor: t.colors.border,
              paddingHorizontal: t.space[4],
              paddingTop: t.space[4],
              paddingBottom: insets.bottom + t.space[4],
              gap: t.space[3],
            }}
          >
            <Text variant="title">{i18n.t('me.timeZone.title')}</Text>
            <Text muted variant="caption">
              {i18n.t('me.timeZone.intro')}
            </Text>
            {error ? <Banner tone="danger">{error}</Banner> : null}
            <TextField
              label={i18n.t('me.timeZone.searchLabel')}
              placeholder={i18n.t('me.timeZone.searchPlaceholder')}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              testID="tz-search"
            />
            <ScrollView
              accessibilityRole="radiogroup"
              accessibilityLabel={i18n.t('me.timeZone.title')}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: t.space[1] }}
            >
              {query.trim()
                ? null
                : row(
                    'organisation',
                    i18n.t('me.timeZone.sameAsOrganisation', { zone: organisation }),
                    own === null,
                    null,
                  )}
              {matches
                .slice(0, ZONES_SHOWN)
                .map((m) => row(m.zone, m.label, own === m.zone, m.zone))}
              {matches.length === 0 ? (
                <Text muted testID="tz-none">
                  {i18n.t('me.timeZone.none')}
                </Text>
              ) : matches.length > ZONES_SHOWN ? (
                <Text muted variant="caption">
                  {i18n.t('me.timeZone.more', { count: matches.length - ZONES_SHOWN })}
                </Text>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
