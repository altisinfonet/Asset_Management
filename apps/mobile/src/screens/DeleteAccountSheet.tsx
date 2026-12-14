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
import {
  AuthError,
  type DeletionPreview,
  type DeletionResult,
  NetworkError,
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
  if (err instanceof NetworkError) {
    return 'No connection to the server. Deleting your account needs a connection.';
  }
  if (!(err instanceof AuthError)) return 'Something went wrong. Try again.';
  switch (err.code) {
    case 'reauth-failed':
      return 'The password or code is incorrect.';
    case 'last-administrator':
      return 'You are the only Administrator of this organisation. Make someone else Administrator first (in the web app: Settings > Users).';
    case 'account-locked':
    case 'too-many-requests':
      return `Too many attempts. Try again${err.retryAfterSeconds ? ` in ${Math.ceil(err.retryAfterSeconds / 60)} min` : ' later'}.`;
    default:
      return err.message || 'Deleting the account failed. Try again.';
  }
}

/**
 * `2026-12-17T10:00:00Z` -> `17 Dec 2026`: the person's day of that instant (ED-84: their effective zone; UTC before
 * the session loaded it). The phone's own words for the date would need Intl; keep it plain.
 */
export function eraseDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'in a few days';
  const zone = effectiveZone();
  if (zone) return dayText(dayInZone(zone, d));
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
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
    if (!password) found.password = 'Enter your password.';
    if (preview.mfa_required && !/^\d{6}$/.test(code.replace(/\s+/g, '')))
      found.code = 'Enter the 6-digit code from your authenticator app.';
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
        setFieldError({ code: 'Enter the 6-digit code from your authenticator app.' });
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
          Loading what would be deleted...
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
          <Banner tone="success" title="Your account is being deleted">
            {`You are signed out everywhere. Your personal data is erased on ${eraseDate(step.result.erase_after)}. Until then you can cancel with the link in the email we sent you.`}
          </Banner>
          {sent > 0 ? (
            <Text muted>
              {sent === 1
                ? 'We also emailed you a link to confirm deleting your account in 1 other organisation.'
                : `We also emailed you links to confirm deleting your accounts in ${sent} other organisations.`}
            </Text>
          ) : null}
          <Button label="Done" onPress={onDone} testID="delete-finish" />
        </View>
      );
    }
    const { preview } = step;
    const days = preview.grace_days;
    const reachable = preview.other_organisations.filter((o) => !o.last_administrator);
    return (
      <View style={{ gap: t.space[3] }}>
        <Text variant="title" style={{ fontSize: 16 }}>
          What is deleted
        </Text>
        {bullet(
          'Now: you are signed out on every phone and browser, and your API keys stop working.',
          'd1',
        )}
        {bullet(
          `After ${days} days: your name, email address, phone number and other personal details, your notifications and saved views.`,
          'd2',
        )}
        <Text variant="title" style={{ fontSize: 16 }}>
          What is kept, without your details
        </Text>
        {bullet(
          `${organisation || 'The organisation'}'s records: which assets you had and when, stocktakes, repairs and the audit log show "Erased person".`,
          'k1',
        )}
        {preview.items_checked_out > 0 ? (
          <Banner tone="warning" testID="delete-items">
            {preview.items_checked_out === 1
              ? '1 item is still checked out to you. It stays recorded under "Erased person"; your administrators are told.'
              : `${preview.items_checked_out} items are still checked out to you. They stay recorded under "Erased person"; your administrators are told.`}
          </Banner>
        ) : null}
        {onOpenInfo ? (
          <Button
            label="How account deletion works"
            variant="ghost"
            icon="external-link"
            onPress={onOpenInfo}
            testID="delete-info"
          />
        ) : null}
        {preview.last_administrator ? (
          <Banner
            tone="danger"
            title={`You are the only Administrator of ${organisation || 'this organisation'}`}
            testID="delete-last-admin"
          >
            An organisation needs at least one Administrator. Make someone else Administrator first
            (in the web app: Settings &gt; Users), then delete your account. To close the whole
            organisation, contact support.
          </Banner>
        ) : queued > 0 ? (
          <>
            <Banner tone="warning" title={queuedSentence(queued)} testID="delete-blocked">
              Send them first (Retry now in the queue, or discard what failed): they would be lost
              with your sign-in.
            </Banner>
            <Button
              label="Open the queue"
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
              Confirm it is you
            </Text>
            <TextField
              label="Password"
              hint={`The password of ${email}`}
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
                label="Authenticator code"
                hint="The 6-digit code from your authenticator app"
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
                  {`Also delete my accounts in ${reachable.map((o) => o.name).join(', ')} (we email you a link for each)`}
                </Text>
                <Switch
                  value={all}
                  onValueChange={setAll}
                  accessibilityLabel="Also delete my accounts in other organisations with this email"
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
              label="Delete my account"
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
            accessibilityLabel="Close"
            accessibilityHint="Closes Delete my account"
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
                Delete my account
              </RNText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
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
                  {`Your account in ${organisation || 'this organisation'} is switched off at once; your personal data is erased a few days later.`}
                </Text>
              ) : null}
              {body()}
              {step.kind !== 'done' ? (
                <Button
                  label="Keep my account"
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
