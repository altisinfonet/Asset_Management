import type { TypedClient } from '@assettracker/api-client';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  Text as RNText,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/i18n';
import {
  expiryBadge,
  expiryState,
  type Holder,
  type License,
  pickable,
  searchLicenses,
  seatsText,
} from '@/lib/licenses';
import { alpha, Badge, Banner, Button, Icon, Text, TextField } from '@/ui/kit';
import { useReducedMotion } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';
import { SHEET_MAX_HEIGHT } from './SwitchOrganisationSheet';

/** The smallest tap target in the sheet (dp). */
const TARGET = 48;
/** Typing pauses this long before the search is sent. */
const SEARCH_DELAY_MS = 250;

/** What giving the seat came to: done, saved for later (both close the sheet), or refused (shown). */
export type PickOutcome = 'done' | 'queued' | { refused: { title: string; body: string } };

/**
 * **Add licence** (0.5.1): a bottom sheet over the asset card or the person view, like Switch
 * organisation (React Native's own `Modal`, Expo Go). Search the licences (product, order number,
 * "licensed to"); each row shows "40 of 60 seats used", the publisher and Expired / Expiring soon; a
 * full or over-assigned licence (or one already held) is disabled with the reason. Choose one, then
 * **Give a seat to <holder>**. A refusal (no free seat meanwhile: the API's own words) stays in the
 * sheet and the list is read again; done or saved for later closes it.
 */
export function AddLicenceSheet({
  visible,
  api,
  holder,
  heldIds,
  onGive,
  onClose,
}: {
  visible: boolean;
  api: TypedClient | null;
  holder: Holder;
  /** Licences the holder already has a seat of (disabled). */
  heldIds: ReadonlySet<string>;
  onGive: (license: License) => Promise<PickOutcome>;
  onClose: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const reduced = useReducedMotion();
  const title = useRef<ComponentRef<typeof RNText>>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<License[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [publishers, setPublishers] = useState<Record<string, string | null>>({});
  const [chosen, setChosen] = useState<License | null>(null);
  const [refusal, setRefusal] = useState<{ title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const latest = useRef(0);

  // A fresh sheet each time it opens.
  useEffect(() => {
    if (!visible) return;
    setQuery('');
    setChosen(null);
    setRefusal(null);
    setResults(null);
    setRound((n) => n + 1);
    const timer = setTimeout(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    }, 300);
    return () => clearTimeout(timer);
  }, [visible]);

  // The search (after a short pause in typing), and the publishers of what it found.
  useEffect(() => {
    if (!visible || !api) return;
    const id = ++latest.current;
    const timer = setTimeout(
      () => {
        void (async () => {
          try {
            const found = await searchLicenses(api, query);
            if (id !== latest.current) return;
            setFailed(false);
            setResults(found);
            const missing = [
              ...new Set(found.map((l) => l.manufacturer_id).filter((v): v is string => !!v)),
            ].filter((m) => !(m in publishers));
            if (missing.length === 0) return;
            const names = await Promise.all(
              missing.map(async (m) => {
                try {
                  const { data } = await api.GET('/v1/manufacturers/{id}', {
                    params: { path: { id: m } },
                  });
                  return [m, data?.name ?? null] as const;
                } catch {
                  return [m, null] as const;
                }
              }),
            );
            setPublishers((p) => ({ ...p, ...Object.fromEntries(names) }));
          } catch {
            if (id === latest.current) setFailed(true);
          }
        })();
      },
      query ? SEARCH_DELAY_MS : 0,
    );
    return () => clearTimeout(timer);
    // (the publishers found are a cache: not a reason to search again)
  }, [visible, api, query, round]);

  const close = () => {
    if (!busy) onClose();
  };

  const give = async () => {
    if (!chosen) return;
    setBusy(true);
    setRefusal(null);
    try {
      const outcome = await onGive(chosen);
      if (outcome === 'done' || outcome === 'queued') {
        onClose();
        return;
      }
      setRefusal(outcome.refused);
      setChosen(null);
      setRound((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      transparent
      visible={visible}
      animationType={reduced ? 'none' : 'slide'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
      testID="licence-sheet-modal"
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          accessibilityViewIsModal
          style={{ flex: 1, justifyContent: 'flex-end' }}
          testID="licence-sheet"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t('licences.add.close')}
            accessibilityHint={i18n.t('licences.add.closeHint')}
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={close}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: alpha(t.colors.scrim, 0.6),
            }}
            testID="licence-sheet-backdrop"
          />
          <View
            style={{
              maxHeight: Math.round(screen.height * SHEET_MAX_HEIGHT),
              backgroundColor: t.colors.surface,
              borderTopLeftRadius: t.radius.sheet,
              borderTopRightRadius: t.radius.sheet,
              borderTopWidth: 1,
              borderColor: t.colors.border,
              paddingTop: 10,
            }}
          >
            <View
              style={{
                alignSelf: 'center',
                width: 44,
                height: 5,
                borderRadius: 3,
                backgroundColor: t.colors.borderStrong,
              }}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.space[2],
                paddingLeft: t.space[5],
                paddingRight: t.space[2],
                paddingTop: t.space[2],
              }}
            >
              <RNText
                ref={title}
                accessibilityRole="header"
                testID="licence-sheet-title"
                style={[t.text.title, t.font.semibold, { flex: 1, color: t.colors.text }]}
              >
                {i18n.t('licences.add.title')}
              </RNText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={i18n.t('licences.add.close')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={close}
                testID="licence-sheet-close"
                style={({ pressed }) => ({
                  width: TARGET,
                  height: TARGET,
                  borderRadius: TARGET / 2,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: busy ? 0.4 : 1,
                  backgroundColor: pressed ? t.colors.sunken : 'transparent',
                })}
              >
                <Icon name="x" size={22} color={t.colors.muted} />
              </Pressable>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              bounces={false}
              contentContainerStyle={{
                paddingHorizontal: t.space[5],
                paddingTop: t.space[1],
                paddingBottom: Math.max(insets.bottom, t.space[3]) + t.space[3],
                gap: t.space[3],
              }}
            >
              <Text muted variant="caption">
                {holder.type === 'asset'
                  ? i18n.t('licences.add.seatForAsset', { holder: holder.label })
                  : i18n.t('licences.add.seatFor', { holder: holder.label })}
              </Text>
              <TextField
                label={i18n.t('licences.add.search')}
                placeholder={i18n.t('licences.add.searchPlaceholder')}
                value={query}
                onChangeText={(v) => {
                  setQuery(v);
                  setChosen(null);
                }}
                autoCorrect={false}
                returnKeyType="search"
                testID="licence-search"
              />
              {refusal ? (
                <Banner tone="danger" title={refusal.title} testID="licence-sheet-refused">
                  {refusal.body}
                </Banner>
              ) : null}
              {failed ? (
                <Banner tone="warning" testID="licence-sheet-failed">
                  {i18n.t('licences.add.searchFailed')}
                </Banner>
              ) : results === null ? (
                <ActivityIndicator
                  accessibilityLabel={i18n.t('licences.add.searching')}
                  color={t.colors.primary.solid}
                />
              ) : results.length === 0 ? (
                <Text muted testID="licence-sheet-empty">
                  {i18n.t('licences.add.noMatch')}
                </Text>
              ) : (
                <View accessibilityRole="list">
                  {results.map((l, i) => (
                    <LicenceOption
                      key={l.id}
                      license={l}
                      publisher={l.manufacturer_id ? (publishers[l.manufacturer_id] ?? null) : null}
                      check={pickable(l, heldIds)}
                      selected={chosen?.id === l.id}
                      last={i === results.length - 1}
                      onPress={() => {
                        setChosen(l);
                        setRefusal(null);
                      }}
                    />
                  ))}
                </View>
              )}
              <Button
                label={
                  chosen
                    ? i18n.t('licences.add.give', { holder: holder.label })
                    : i18n.t('licences.add.choose')
                }
                icon="key"
                disabled={!chosen}
                loading={busy}
                onPress={() => void give()}
                accessibilityHint={
                  chosen
                    ? i18n.t('licences.add.giveHint', {
                        holder: holder.label,
                        licence: chosen.name,
                      })
                    : undefined
                }
                testID="licence-sheet-give"
              />
              <Button
                label={i18n.t('common.cancel')}
                variant="ghost"
                onPress={close}
                disabled={busy}
                testID="licence-sheet-cancel"
              />
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** One licence of the search: name, publisher, seats used, expiry; disabled with its reason. */
function LicenceOption({
  license,
  publisher,
  check,
  selected,
  last,
  onPress,
}: {
  license: License;
  publisher: string | null;
  check: ReturnType<typeof pickable>;
  selected: boolean;
  last: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const badge = expiryBadge(expiryState(license));
  const disabled = !check.ok;
  const reason = check.ok ? null : check.reason;
  const line = [publisher, seatsText(license)].filter(Boolean).join(' · ');
  const label = [license.name, publisher, seatsText(license), badge?.label, reason]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={disabled ? undefined : i18n.t('licences.add.chooseHint')}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      testID={`licence-option-${license.id}`}
      style={({ pressed }) => ({
        minHeight: TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        paddingVertical: t.space[3],
        paddingHorizontal: t.space[2],
        borderRadius: t.radius.tile,
        borderBottomWidth: last || selected ? 0 : 1,
        borderBottomColor: t.colors.border,
        backgroundColor: selected ? t.colors.primary.subtle : 'transparent',
        opacity: disabled ? 0.6 : pressed ? 0.8 : 1,
      })}
    >
      <Icon
        name={selected ? 'check-circle' : disabled ? 'slash' : 'key'}
        size={20}
        color={selected ? t.colors.primary.text : disabled ? t.colors.muted : t.colors.violet.text}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <RNText style={[t.text.body, t.font.semibold, { color: t.colors.text }]}>
          {license.name}
        </RNText>
        <RNText style={[t.text.caption, t.font.regular, { color: t.colors.muted }]}>{line}</RNText>
        {reason ? (
          <RNText
            testID={`licence-option-${license.id}-reason`}
            style={[t.text.caption, t.font.medium, { color: t.colors.warning.text }]}
          >
            {reason}
          </RNText>
        ) : null}
      </View>
      {badge ? <Badge label={badge.label} tone={badge.tone} /> : null}
    </Pressable>
  );
}
