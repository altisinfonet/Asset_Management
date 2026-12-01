import { useRef, useState } from 'react';
import { View } from 'react-native';
import { type AuthClient, signInMessage } from '@/lib/auth-client';
import { Banner, Button, ListItem, Screen, Text, TextField } from '@/ui/kit';

type Step =
  | { kind: 'credentials' }
  | { kind: 'organisation'; organisations: Array<{ slug: string; name: string }> }
  | { kind: 'code'; challengeId: string; recovery: boolean };

/**
 * MOB-01 (second half), M3-MOB-04: email and password, the organisation when the email belongs to
 * several, then the 6-digit code (sent by itself once six digits are in, as on the web since 0.2.15)
 * or a recovery code. Google/Microsoft sign-in is not offered in 0.3.1 (the server has no OIDC yet).
 */
export function SignInScreen({
  auth,
  serverUrl,
  organisation,
  notice,
  onSignedIn,
  onChangeServer,
}: {
  auth: AuthClient;
  serverUrl: string;
  organisation?: string;
  notice?: string | null;
  onSignedIn: () => Promise<void> | void;
  onChangeServer: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The 6 digits last sent by themselves: the same code is never sent twice in a row. */
  const sentCode = useRef<string | null>(null);

  async function run(action: () => ReturnType<AuthClient['signIn']>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.status === 'signed-in') {
        setPassword('');
        await onSignedIn();
      } else if (result.status === 'mfa') {
        setCode('');
        sentCode.current = null;
        setStep({ kind: 'code', challengeId: result.challengeId, recovery: false });
      } else {
        setStep({ kind: 'organisation', organisations: result.organisations });
      }
    } catch (err) {
      setError(signInMessage(err));
      const message = signInMessage(err);
      if (message.startsWith('The sign-in took too long')) {
        setStep({ kind: 'credentials' });
      }
    } finally {
      setBusy(false);
    }
  }

  const submitCredentials = (slug?: string) =>
    run(() => auth.signIn(email.trim(), password, slug ?? organisation));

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
      <View style={{ gap: 4, marginTop: 24 }}>
        <Text variant="heading">Sign in</Text>
        <Text muted>{`to ${serverUrl}`}</Text>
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
            label="Email"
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
            label="Password"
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
            label="Sign in"
            onPress={() => void submitCredentials()}
            loading={busy}
            disabled={!email.trim() || !password}
            testID="sign-in"
          />
          <Button
            label="Change server"
            variant="ghost"
            onPress={onChangeServer}
            testID="change-server"
          />
        </>
      ) : null}

      {step.kind === 'organisation' ? (
        <View style={{ gap: 8 }}>
          <Text variant="title">Choose your organisation</Text>
          <Text muted>This email address belongs to more than one organisation.</Text>
          {step.organisations.map((o) => (
            <ListItem
              key={o.slug}
              title={o.name}
              subtitle={o.slug}
              onPress={() => void submitCredentials(o.slug)}
              testID={`org-${o.slug}`}
            />
          ))}
          <Button label="Back" variant="ghost" onPress={() => setStep({ kind: 'credentials' })} />
        </View>
      ) : null}

      {step.kind === 'code' ? (
        <View style={{ gap: 16 }}>
          <Text variant="title">Two-step sign-in</Text>
          <Text muted>{email.trim()}</Text>
          {step.recovery ? (
            <>
              <TextField
                label="Recovery code"
                hint="One of the codes you saved when you turned on two-step sign-in. Each works once."
                value={code}
                onChangeText={setCode}
                autoCapitalize="none"
                autoCorrect={false}
                testID="recovery-code"
              />
              <Button
                label="Verify"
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
                label="6-digit code"
                hint="From your authenticator app. It is sent as soon as all six digits are in."
                value={code}
                onChangeText={(v) => onCodeChange(v, step.challengeId)}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                editable={!busy}
                testID="totp"
              />
              {busy ? <Text muted>Checking the code…</Text> : null}
            </>
          )}
          <Button
            label={step.recovery ? 'Use the 6-digit code instead' : 'Use a recovery code'}
            variant="ghost"
            onPress={() => {
              setCode('');
              setError(null);
              setStep({ ...step, recovery: !step.recovery });
            }}
            testID="toggle-recovery"
          />
          <Button
            label="Not you? Start again"
            variant="ghost"
            onPress={() => {
              setPassword('');
              setCode('');
              setError(null);
              setStep({ kind: 'credentials' });
            }}
          />
        </View>
      ) : null}
    </Screen>
  );
}
