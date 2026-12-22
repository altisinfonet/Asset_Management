import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { ltrIsolate, useI18n } from '@/i18n';
import {
  type AuthClient,
  type AuthorizeResult,
  type OpenAuthSession,
  type SignInProvider,
  signInMessage,
  signInRestarts,
} from '@/lib/auth-client';
import { Banner, Button, Card, IconTile, ListItem, Screen, Text, TextField } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

type Step =
  | { kind: 'credentials' }
  | {
      kind: 'organisation';
      organisations: Array<{ slug: string; name: string }>;
      /** A sign-in with Google or Microsoft: the choice goes with this ticket (ED-105). */
      ticket?: string;
    }
  | { kind: 'code'; challengeId: string; recovery: boolean };

/**
 * The system's browser window for sign-ins (ASWebAuthenticationSession on iOS, Custom Tabs on Android): never a web
 * view inside the app, so the app never sees the provider's page or password (RFC 8252).
 */
const systemAuthSession: OpenAuthSession = (url, returnUrl) =>
  WebBrowser.openAuthSessionAsync(url, returnUrl);

/** Stands for `{server}` in the sentence, so the address can be shown in its own (monospace) style. */
const SERVER_MARK = '\u0001';

/**
 * MOB-01 (second half), M3-MOB-04: the app's first screen (the server address is built in, plan
 * decision 32): email and password, the organisation when the email belongs to several, then the
 * 6-digit code (sent by itself once six digits are in, as on the web since 0.2.15) or a recovery code.
 * Under the form, "Sign in with Google / Microsoft" for each provider the server offers (ED-105; no button when it
 * offers none or cannot be reached): the provider's page opens in the system's browser window, and the same
 * organisation and code steps follow. Closing that window goes back to the form without a message. `serverUrl` is
 * shown only in development runs, to tell which stack Expo Go talks to.
 */
export function SignInScreen({
  auth,
  serverUrl,
  notice,
  onSignedIn,
  openAuthSession = systemAuthSession,
}: {
  auth: AuthClient;
  serverUrl?: string;
  notice?: string | null;
  onSignedIn: () => Promise<void> | void;
  /** Tests replace the system's browser window. */
  openAuthSession?: OpenAuthSession;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The 6 digits last sent by themselves: the same code is never sent twice in a row. */
  const sentCode = useRef<string | null>(null);
  /** The providers the server offers (none until it answered, or when it cannot be reached). */
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  /** The provider of the sign-in under way (the code step names its account instead of an email). */
  const [via, setVia] = useState<SignInProvider | null>(null);

  useEffect(() => {
    let live = true;
    auth.signInProviders().then(
      (list) => {
        if (live) setProviders(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [auth]);

  /** `provider`: a sign-in with Google or Microsoft, which cannot go on from a failed step. */
  async function run(action: () => Promise<AuthorizeResult>, provider = false) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.status === 'cancelled') {
        setVia(null);
        setStep({ kind: 'credentials' });
      } else if (result.status === 'signed-in') {
        setPassword('');
        await onSignedIn();
      } else if (result.status === 'mfa') {
        setCode('');
        sentCode.current = null;
        setStep({ kind: 'code', challengeId: result.challengeId, recovery: false });
      } else {
        setStep({
          kind: 'organisation',
          organisations: result.organisations,
          ...(result.ticket ? { ticket: result.ticket } : {}),
        });
      }
    } catch (err) {
      setError(signInMessage(err));
      // a sign-in with a provider cannot be retried from where it failed: back to the form
      if (signInRestarts(err) || provider) {
        setVia(null);
        setStep({ kind: 'credentials' });
      }
    } finally {
      setBusy(false);
    }
  }

  const submitCredentials = (slug?: string) => {
    setVia(null);
    return run(() => auth.signIn(email.trim(), password, slug));
  };

  const signInWith = (provider: SignInProvider) => {
    setVia(provider);
    return run(() => auth.signInWithProvider(provider.id, openAuthSession), true);
  };

  const chooseOrganisation = (slug: string, ticket?: string) =>
    ticket ? run(() => auth.continueWithProvider(ticket, slug), true) : submitCredentials(slug);

  function onCodeChange(value: string, challengeId: string) {
    const digits = value.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && sentCode.current !== digits && !busy) {
      sentCode.current = digits;
      void run(() => auth.verifySecondFactor(challengeId, 'totp', digits));
    }
  }

  return (
    <Screen testID="sign-in-screen">
      <View style={{ gap: t.space[1], marginTop: t.space[6], alignItems: 'center' }}>
        <Text variant="heading" style={{ textAlign: 'center' }}>
          {i18n.t('auth.signIn.title')}
        </Text>
        {serverUrl ? (
          <RNText
            style={[t.text.caption, t.font.regular, { color: t.colors.muted, fontSize: 14 }]}
            testID="sign-in-server"
          >
            {i18n
              .t('auth.signIn.toServer', { server: SERVER_MARK })
              .split(SERVER_MARK)
              .map((part, index) =>
                index === 0 ? (
                  part
                ) : (
                  <RNText key={index}>
                    <RNText style={[t.font.mono, { color: t.colors.text }]}>
                      {ltrIsolate(serverUrl)}
                    </RNText>
                    {part}
                  </RNText>
                ),
              )}
          </RNText>
        ) : null}
      </View>
      {notice ? <Banner tone="warning">{notice}</Banner> : null}
      {error ? (
        <Banner tone="danger" testID="sign-in-error">
          {error}
        </Banner>
      ) : null}

      {step.kind === 'credentials' ? (
        <>
          <TextField
            label={i18n.t('auth.fields.email')}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            autoComplete="email"
            testID="email"
          />
          <TextField
            label={i18n.t('auth.fields.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="password"
            autoComplete="password"
            returnKeyType="go"
            onSubmitEditing={() => void submitCredentials()}
            testID="password"
          />
          <Button
            label={i18n.t('auth.signIn.submit')}
            onPress={() => void submitCredentials()}
            loading={busy}
            disabled={!email.trim() || !password}
            testID="sign-in"
          />
          {providers.length > 0 ? (
            <>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
                <Text muted variant="caption">
                  {i18n.t('auth.signIn.or')}
                </Text>
                <View style={{ flex: 1, height: 1, backgroundColor: t.colors.border }} />
              </View>
              {providers.map((p) => (
                <Button
                  key={p.id}
                  label={i18n.t('auth.signIn.withProvider', { provider: p.name })}
                  accessibilityHint={i18n.t('auth.signIn.withProviderHint', { provider: p.name })}
                  variant="secondary"
                  onPress={() => void signInWith(p)}
                  loading={busy && via?.id === p.id}
                  disabled={busy}
                  testID={`sign-in-${p.id}`}
                />
              ))}
            </>
          ) : null}
        </>
      ) : null}

      {step.kind === 'organisation' ? (
        <Card style={{ gap: t.space[2] }}>
          <Text variant="title">{i18n.t('auth.signIn.organisation.title')}</Text>
          <Text muted>{i18n.t('auth.signIn.organisation.body')}</Text>
          <View>
            {step.organisations.map((o, i) => (
              <ListItem
                key={o.slug}
                title={o.name}
                subtitle={o.slug}
                mono
                icon="briefcase"
                iconColor={t.colors.violet.text}
                last={i === step.organisations.length - 1}
                onPress={() => void chooseOrganisation(o.slug, step.ticket)}
                testID={`org-${o.slug}`}
              />
            ))}
          </View>
          <Button
            label={i18n.t('common.back')}
            variant="ghost"
            onPress={() => {
              setVia(null);
              setStep({ kind: 'credentials' });
            }}
          />
        </Card>
      ) : null}

      {step.kind === 'code' ? (
        <Card style={{ gap: t.space[4], borderRadius: t.radius.hero, padding: t.space[5] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <IconTile name="shield" color={t.colors.violet.text} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="title" style={{ fontSize: 16, lineHeight: 22 }}>
                {i18n.t('auth.signIn.code.title')}
              </Text>
              <Text muted variant="caption">
                {via
                  ? i18n.t('auth.signIn.code.providerAccount', { provider: via.name })
                  : email.trim()}
              </Text>
            </View>
          </View>
          {step.recovery ? (
            <>
              <TextField
                label={i18n.t('auth.fields.recoveryCode')}
                hint={i18n.t('auth.signIn.code.recoveryHint')}
                value={code}
                onChangeText={setCode}
                autoCapitalize="none"
                autoCorrect={false}
                style={t.font.mono}
                testID="recovery-code"
              />
              <Button
                label={i18n.t('auth.signIn.code.verify')}
                loading={busy}
                disabled={!code.trim()}
                onPress={() =>
                  void run(() =>
                    auth.verifySecondFactor(step.challengeId, 'recovery_code', code.trim()),
                  )
                }
                testID="verify-recovery"
              />
            </>
          ) : (
            <>
              <TextField
                label={i18n.t('auth.signIn.code.totpLabel')}
                hint={i18n.t('auth.signIn.code.totpHint')}
                value={code}
                onChangeText={(v) => onCodeChange(v, step.challengeId)}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                editable={!busy}
                style={{
                  ...t.font.monoSemibold,
                  fontSize: 24,
                  letterSpacing: 8,
                  textAlign: 'center',
                }}
                testID="totp"
              />
              {busy ? <Text muted>{i18n.t('auth.signIn.code.checking')}</Text> : null}
            </>
          )}
          <View style={{ alignItems: 'center' }}>
            <Button
              label={
                step.recovery
                  ? i18n.t('auth.signIn.code.useTotp')
                  : i18n.t('auth.signIn.code.useRecovery')
              }
              variant="ghost"
              onPress={() => {
                setCode('');
                setError(null);
                setStep({ ...step, recovery: !step.recovery });
              }}
              testID="toggle-recovery"
            />
            <Button
              label={i18n.t('auth.signIn.code.startAgain')}
              variant="ghost"
              onPress={() => {
                setPassword('');
                setCode('');
                setError(null);
                setVia(null);
                setStep({ kind: 'credentials' });
              }}
            />
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}
