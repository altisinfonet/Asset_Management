import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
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
import {
  AuthError,
  NetworkError,
  type Organisation,
  type SwitchResult,
  tooManyAttempts,
} from '@/lib/auth-client';
import { Segmented } from '@/ui/controls';
import { alpha, Banner, Button, Icon, ListItem, Text, TextField } from '@/ui/kit';
import { useReducedMotion } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';

type Method = 'totp' | 'recovery_code';

/** "1 action is" / "3 actions are". */
export function queuedSentence(n: number): string {
  return translator().t('me.queued.title', { count: n });
}

/** The sentence for a refused switch. */
export function switchMessage(err: unknown): string {
  if (err instanceof NetworkError) {
    return translator().t('me.switchOrganisation.problems.offline');
  }
  if (!(err instanceof AuthError)) return translator().t('auth.problems.generic');
  switch (err.code) {
    case 'not-found':
      return translator().t('me.switchOrganisation.problems.notFound');
    case 'conflict':
      return translator().t('me.switchOrganisation.problems.conflict');
    case 'account-locked':
    case 'too-many-requests':
      return tooManyAttempts(err);
    default:
      return err.message || translator().t('me.switchOrganisation.problems.failed');
  }
}

/** The tallest the sheet gets, as a share of the screen. */
export const SHEET_MAX_HEIGHT = 0.85;
/** The smallest tap target in the sheet (dp). */
const TARGET = 48;

/**
 * Switch organisation on the Me tab (M4-TOPS-02, ED-59), as a bottom sheet over Me (founder request
 * 2026-12-04): the other organisations of this email (never anyone else's), refused while the retry
 * queue holds anything (an action is only ever sent to the organisation it was taken in), the chosen
 * organisation's own code when its sign-in has two-step verification. What the phone held of the
 * current organisation is cleared by the switch.
 *
 * React Native's own `Modal` (Expo Go): a dimmed backdrop (a tap closes), the sheet slides up (it just
 * appears with Reduce motion), Android's back closes, nothing closes it while a switch is being sent,
 * and it closes itself after a switch (the app moves to Home).
 */
export function SwitchOrganisationSheet({
  visible,
  organisations,
  queued,
  onSwitch,
  onOpenQueue,
  onRefresh,
  onClose,
}: {
  visible: boolean;
  organisations: Organisation[];
  /** Actions in the retry queue (waiting, sending or failed). */
  queued: number;
  onSwitch: (slug: string, mfa?: { method: Method; code: string }) => Promise<SwitchResult>;
  onOpenQueue: () => void;
  /** The list may be stale (an organisation was removed): read it again. */
  onRefresh: () => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const reduced = useReducedMotion();
  const title = useRef<ComponentRef<typeof RNText>>(null);
  const current = organisations.find((o) => o.current);
  const others = organisations.filter((o) => !o.current);
  const [target, setTarget] = useState<Organisation | null>(null);
  const [askCode, setAskCode] = useState(false);
  const [method, setMethod] = useState<Method>('totp');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Screen readers start on the sheet's title, which announces it.
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    }, 300);
    return () => clearTimeout(timer);
  }, [visible]);

  /** Back, the backdrop, Close and Cancel: never while a switch is being sent. */
  const close = () => {
    if (!busy) onClose();
  };

  const choose = (o: Organisation) => {
    setTarget(o);
    setAskCode(o.mfa_required);
    setMethod('totp');
    setCode('');
    setCodeError(null);
    setError(null);
  };

  const submit = async () => {
    if (!target) return;
    const needs = askCode;
    if (needs && !code.trim()) {
      setCodeError(i18n.t('me.switchOrganisation.enterCode'));
      return;
    }
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      const result = await onSwitch(target.slug, needs ? { method, code } : undefined);
      if (result.status === 'mfa') setAskCode(true);
      // The app moves to Home: the sheet goes with Me.
      else if (result.status === 'switched') onClose();
    } catch (err) {
      if (err instanceof AuthError && err.code === 'mfa-invalid-code') {
        setCodeError(i18n.t('auth.problems.invalidCode'));
      } else {
        setError(switchMessage(err));
        if (err instanceof AuthError && err.code === 'not-found') {
          setTarget(null);
          onRefresh();
        }
      }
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
      testID="switch-sheet-modal"
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          accessibilityViewIsModal
          style={{ flex: 1, justifyContent: 'flex-end' }}
          testID="switch-sheet"
        >
          {/* The dimmed backdrop: a tap closes, except while a switch is being sent. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t('me.close')}
            accessibilityHint={i18n.t('me.switchOrganisation.closeHint')}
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
            testID="switch-backdrop"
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
            {/* The sheet's grab handle (decorative). */}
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
                testID="switch-organisation"
                style={[t.text.title, t.font.semibold, { flex: 1, color: t.colors.text }]}
              >
                {i18n.t('me.switchOrganisation.title')}
              </RNText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={i18n.t('me.close')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={close}
                testID="switch-close"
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
                {current
                  ? i18n.t('me.switchOrganisation.inCurrent', { name: current.name })
                  : i18n.t('me.switchOrganisation.others')}
              </Text>
              {queued > 0 ? (
                <>
                  <Banner tone="warning" title={queuedSentence(queued)} testID="switch-blocked">
                    {i18n.t('me.switchOrganisation.blocked')}
                  </Banner>
                  <Button
                    label={i18n.t('common.openQueue')}
                    variant="secondary"
                    icon="upload-cloud"
                    onPress={() => {
                      onClose();
                      onOpenQueue();
                    }}
                    testID="switch-open-queue"
                  />
                </>
              ) : (
                <View>
                  {others.map((o, i) => (
                    <ListItem
                      key={o.slug}
                      title={o.name}
                      subtitle={o.mfa_required ? i18n.t('me.switchOrganisation.asksForCode') : null}
                      icon={target?.slug === o.slug ? 'check-circle' : 'briefcase'}
                      iconColor={
                        target?.slug === o.slug ? t.colors.success.text : t.colors.violet.text
                      }
                      onPress={() => choose(o)}
                      accessibilityHint={i18n.t('me.switchOrganisation.chooseHint', {
                        name: o.name,
                      })}
                      last={i === others.length - 1}
                      testID={`switch-to-${o.slug}`}
                    />
                  ))}
                </View>
              )}
              {error ? (
                <Banner tone="danger" testID="switch-error">
                  {error}
                </Banner>
              ) : null}
              {target && queued === 0 ? (
                <View style={{ gap: t.space[3] }}>
                  <Banner tone="info">
                    {i18n.t('me.switchOrganisation.willClear', {
                      target: target.name,
                      current: current?.name ?? i18n.t('me.thisOrganisation'),
                    })}
                  </Banner>
                  {askCode ? (
                    <>
                      <Segmented
                        label={i18n.t('me.switchOrganisation.verifyFor', { name: target.name })}
                        options={[
                          {
                            value: 'totp',
                            label: i18n.t('me.switchOrganisation.authenticatorCode'),
                          },
                          {
                            value: 'recovery_code',
                            label: i18n.t('me.switchOrganisation.recoveryCode'),
                          },
                        ]}
                        value={method}
                        onChange={(m) => {
                          setMethod(m);
                          setCode('');
                          setCodeError(null);
                        }}
                        testID="switch-method"
                      />
                      <TextField
                        label={
                          method === 'totp'
                            ? i18n.t('me.switchOrganisation.codeLabel')
                            : i18n.t('me.switchOrganisation.recoveryCode')
                        }
                        hint={i18n.t('me.switchOrganisation.codeHint', { name: target.name })}
                        value={code}
                        onChangeText={setCode}
                        keyboardType={method === 'totp' ? 'number-pad' : 'default'}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        textContentType="oneTimeCode"
                        error={codeError}
                        testID="switch-code"
                      />
                    </>
                  ) : null}
                  <Button
                    label={i18n.t('me.switchOrganisation.confirm', { name: target.name })}
                    icon="repeat"
                    loading={busy}
                    onPress={() => void submit()}
                    testID="switch-confirm"
                  />
                </View>
              ) : null}
              <Button
                label={i18n.t('common.cancel')}
                variant="ghost"
                onPress={close}
                disabled={busy}
                testID="switch-cancel"
              />
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
