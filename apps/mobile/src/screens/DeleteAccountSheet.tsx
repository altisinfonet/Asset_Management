import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  Text as RNText,
  ScrollView,
  Switch,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { i18n as translator, useI18n } from '@/i18n';
import {
  AuthError,
  type DeletionPreview,
  type DeletionResult,
  NetworkError,
  tooManyAttempts,
} from '@/lib/auth-client';
import { alpha, Banner, Button, Icon, Text, TextField } from '@/ui/kit';
import { useReducedMotion } from '@/ui/LaunchScreen';
import { useTheme } from '@/ui/theme';
import { queuedSentence, SHEET_MAX_HEIGHT } from './SwitchOrganisationSheet';
import { dayInZone } from '@assettracker/schemas';
import { dayText, effectiveZone } from '@/lib/time-zone';

/** The smallest tap target in the sheet (dp). */
const TARGET = 48;

/** The sentence for a refused deletion. */
export function deletionMessage(err: unknown): string {
  if (err instanceof NetworkError) return translator().t('me.deleteAccount.problems.offline');
  if (!(err instanceof AuthError)) return translator().t('auth.problems.generic');
  switch (err.code) {
    case 'reauth-failed':
      return translator().t('me.deleteAccount.problems.wrongPassword');
    case 'last-administrator':
      return translator().t('me.deleteAccount.problems.lastAdministrator');
    case 'account-locked':
    case 'too-many-requests':
      return tooManyAttempts(err);
    default:
      return err.message || translator().t('me.deleteAccount.problems.failed');
  }
}

/**
 * `2026-12-17T10:00:00Z` -> `17 Dec 2026`: the person's day of that instant (ED-84: their effective zone; UTC before
 * the session loaded it), written in the person's language and regional format.
 */
export function eraseDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return translator().t('me.deleteAccount.done.fewDays');
  const zone = effectiveZone();
  if (zone) return dayText(dayInZone(zone, d));
  return translator().formatDate(d, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

type Step =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string }
  | { kind: 'form'; preview: DeletionPreview }
  | { kind: 'done'; result: DeletionResult };

/**
 * "Delete my account" on the Me tab (M6-MOBL-02, ED-80; App Store 5.1.1(v): the deletion starts inside the app).
 * A bottom sheet like Switch organisation: what is deleted, what is kept and when; refused for the organisation's
 * only Administrator; the password and, with two-step verification, the authenticator code; optionally the
 * accounts of the same email in other organisations (a confirmation link is emailed for each). Never queued: it
 * needs a connection, and it waits while the retry queue holds anything (those actions would be lost with the
 * sign-in). After it the phone is signed out.
 */
export function DeleteAccountSheet({
  visible,
  email,
  organisation,
  queued,
  load,
  onDelete,
  onDone,
  onOpenQueue,
  onOpenInfo,
  onClose,
}: {
  visible: boolean;
  email: string;
  organisation: string;
  /** Actions in the retry queue (waiting, sending or failed). */
  queued: number;
  load: () => Promise<DeletionPreview>;
  onDelete: (input: {
    password: string;
    totpCode?: string;
    allOrganisations: boolean;
  }) => Promise<DeletionResult>;
  /** After the result was read: sign the phone out. */
  onDone: () => void;
  onOpenQueue: () => void;
  /** Opens the public page on account deletion, if the app knows its address. */
  onOpenInfo?: (() => void) | null;
  onClose: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const reduced = useReducedMotion();
  const title = useRef<ComponentRef<typeof RNText>>(null);
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [all, setAll] = useState(false);
  const [fieldError, setFieldError] = useState<{ password?: string; code?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    load().then(
      (preview) => !cancelled && setStep({ kind: 'form', preview }),
      (err: unknown) => !cancelled && setStep({ kind: 'failed', message: deletionMessage(err) }),
    );
    const timer = setTimeout(() => {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // the sheet is mounted afresh for each opening (a new key): `load` of that opening is the one to read
  }, [visible]);

  /** Back, the backdrop, Close and Keep: never while the deletion is being sent, and never after it. */
  const close = () => {
    if (busy) return;
    if (step.kind === 'done') onDone();
    else onClose();
  };

  const submit = async (preview: DeletionPreview) => {
    const found: typeof fieldError = {};
    if (!password) found.password = i18n.t('me.deleteAccount.enterPassword');
    if (preview.mfa_required && !/^\d{6}$/.test(code.replace(/\s+/g, '')))
      found.code = i18n.t('me.deleteAccount.enterCode');
    setFieldError(found);
    if (found.password || found.code) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onDelete({
        password,
        ...(preview.mfa_required ? { totpCode: code } : {}),
        allOrganisations: all,
      });
      setPassword('');
      setCode('');
      setStep({ kind: 'done', result });
    } catch (err) {
      if (err instanceof AuthError && err.code === 'reauth-failed') {
        setFieldError({ password: deletionMessage(err) });
      } else if (err instanceof AuthError && err.status === 422) {
        setFieldError({ code: i18n.t('me.deleteAccount.enterCode') });
      } else {
        setError(deletionMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const bullet = (text: string, key: string) => (
    <View key={key} style={{ flexDirection: 'row', gap: t.space[2] }}>
      <Text muted>{'•'}</Text>
      <Text muted style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );

  const body = () => {
    if (step.kind === 'loading') {
      return (
        <Text muted testID="delete-loading">
          {i18n.t('me.deleteAccount.loading')}
        </Text>
      );
    }
    if (step.kind === 'failed') {
      return (
        <Banner tone="danger" testID="delete-error">
          {step.message}
        </Banner>
      );
    }
    if (step.kind === 'done') {
      const sent = step.result.other_organisations.filter(
        (o) => o.outcome === 'confirmation_sent',
      ).length;
      return (
        <View style={{ gap: t.space[3] }} testID="delete-done">
          <Banner tone="success" title={i18n.t('me.deleteAccount.done.title')}>
            {i18n.t('me.deleteAccount.done.body', { date: eraseDate(step.result.erase_after) })}
          </Banner>
          {sent > 0 ? (
            <Text muted>{i18n.t('me.deleteAccount.done.others', { count: sent })}</Text>
          ) : null}
          <Button label={i18n.t('common.done')} onPress={onDone} testID="delete-finish" />
        </View>
      );
    }
    const { preview } = step;
    const days = preview.grace_days;
    const reachable = preview.other_organisations.filter((o) => !o.last_administrator);
    return (
      <View style={{ gap: t.space[3] }}>
        <Text variant="title" style={{ fontSize: 16 }}>
          {i18n.t('me.deleteAccount.deleted.title')}
        </Text>
        {bullet(i18n.t('me.deleteAccount.deleted.now'), 'd1')}
        {bullet(i18n.t('me.deleteAccount.deleted.later', { days }), 'd2')}
        <Text variant="title" style={{ fontSize: 16 }}>
          {i18n.t('me.deleteAccount.kept.title')}
        </Text>
        {bullet(
          i18n.t('me.deleteAccount.kept.records', {
            organisation: organisation || i18n.t('me.deleteAccount.kept.theOrganisation'),
          }),
          'k1',
        )}
        {preview.items_checked_out > 0 ? (
          <Banner tone="warning" testID="delete-items">
            {i18n.t('me.deleteAccount.kept.items', { count: preview.items_checked_out })}
          </Banner>
        ) : null}
        {onOpenInfo ? (
          <Button
            label={i18n.t('me.deleteAccount.howItWorks')}
            variant="ghost"
            icon="external-link"
            onPress={onOpenInfo}
            testID="delete-info"
          />
        ) : null}
        {preview.last_administrator ? (
          <Banner
            tone="danger"
            title={i18n.t('me.deleteAccount.lastAdministrator', {
              organisation: organisation || i18n.t('me.thisOrganisation'),
            })}
            testID="delete-last-admin"
          >
            {i18n.t('me.deleteAccount.lastAdministratorBody')}
          </Banner>
        ) : queued > 0 ? (
          <>
            <Banner tone="warning" title={queuedSentence(queued)} testID="delete-blocked">
              {i18n.t('me.deleteAccount.blocked')}
            </Banner>
            <Button
              label={i18n.t('common.openQueue')}
              variant="secondary"
              icon="upload-cloud"
              onPress={() => {
                onClose();
                onOpenQueue();
              }}
              testID="delete-open-queue"
            />
          </>
        ) : (
          <View style={{ gap: t.space[3] }}>
            <Text variant="title" style={{ fontSize: 16 }}>
              {i18n.t('me.deleteAccount.confirmTitle')}
            </Text>
            <TextField
              label={i18n.t('auth.fields.password')}
              hint={i18n.t('me.deleteAccount.passwordHint', { email })}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="password"
              error={fieldError.password ?? null}
              testID="delete-password"
            />
            {preview.mfa_required ? (
              <TextField
                label={i18n.t('me.deleteAccount.codeLabel')}
                hint={i18n.t('me.deleteAccount.codeHint')}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                error={fieldError.code ?? null}
                testID="delete-code"
              />
            ) : null}
            {reachable.length > 0 ? (
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}
                testID="delete-all-row"
              >
                <Text style={{ flex: 1 }}>
                  {i18n.t('me.deleteAccount.all', {
                    organisations: reachable.map((o) => o.name).join(', '),
                  })}
                </Text>
                <Switch
                  value={all}
                  onValueChange={setAll}
                  accessibilityLabel={i18n.t('me.deleteAccount.allLabel')}
                  testID="delete-all"
                />
              </View>
            ) : null}
            {error ? (
              <Banner tone="danger" testID="delete-error">
                {error}
              </Banner>
            ) : null}
            <Button
              label={i18n.t('me.deleteAccount.title')}
              variant="danger"
              icon="user-x"
              loading={busy}
              onPress={() => void submit(preview)}
              testID="delete-confirm"
            />
          </View>
        )}
      </View>
    );
  };

  return (
    <Modal
      transparent
      visible={visible}
      animationType={reduced ? 'none' : 'slide'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
      testID="delete-sheet-modal"
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View
          accessibilityViewIsModal
          style={{ flex: 1, justifyContent: 'flex-end' }}
          testID="delete-sheet"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={i18n.t('me.close')}
            accessibilityHint={i18n.t('me.deleteAccount.closeHint')}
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
            testID="delete-backdrop"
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
                testID="delete-title"
                style={[t.text.title, t.font.semibold, { flex: 1, color: t.colors.text }]}
              >
                {i18n.t('me.deleteAccount.title')}
              </RNText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={i18n.t('me.close')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={close}
                testID="delete-close"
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
              {step.kind !== 'done' ? (
                <Text muted variant="caption">
                  {i18n.t('me.deleteAccount.switchedOff', {
                    organisation: organisation || i18n.t('me.thisOrganisation'),
                  })}
                </Text>
              ) : null}
              {body()}
              {step.kind !== 'done' ? (
                <Button
                  label={i18n.t('me.deleteAccount.keep')}
                  variant="ghost"
                  onPress={close}
                  disabled={busy}
                  testID="delete-cancel"
                />
              ) : null}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
