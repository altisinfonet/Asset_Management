import { useState } from 'react';
import { View } from 'react-native';
import { AuthError, NetworkError, type Organisation, type SwitchResult } from '@/lib/auth-client';
import { Segmented } from '@/ui/controls';
import { Banner, Button, Card, ListItem, Text, TextField } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

type Method = 'totp' | 'recovery_code';

/** "1 action is" / "3 actions are". */
export function queuedSentence(n: number): string {
  return n === 1 ? '1 action is waiting to be sent' : `${n} actions are waiting to be sent`;
}

/** The sentence for a refused switch. */
export function switchMessage(err: unknown): string {
  if (err instanceof NetworkError) {
    return 'No connection to the server. Switching organisation needs a connection.';
  }
  if (!(err instanceof AuthError)) return 'Something went wrong. Try again.';
  switch (err.code) {
    case 'not-found':
      return 'That organisation is no longer available to you.';
    case 'conflict':
      return 'You are already signed in to that organisation.';
    case 'account-locked':
    case 'too-many-requests':
      return `Too many attempts. Try again${err.retryAfterSeconds ? ` in ${Math.ceil(err.retryAfterSeconds / 60)} min` : ' later'}.`;
    default:
      return err.message || 'Switching failed. Try again.';
  }
}

/**
 * Switch organisation on the Me tab (M4-TOPS-02, ED-59): the other organisations of this email (never
 * anyone else's), refused while the retry queue holds anything (an action is only ever sent to the
 * organisation it was taken in), the chosen organisation's own code when its sign-in has two-step
 * verification. What the phone held of the current organisation is cleared by the switch.
 */
export function SwitchOrganisationCard({
  organisations,
  queued,
  onSwitch,
  onOpenQueue,
  onRefresh,
  onClose,
}: {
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
  const current = organisations.find((o) => o.current);
  const others = organisations.filter((o) => !o.current);
  const [target, setTarget] = useState<Organisation | null>(null);
  const [askCode, setAskCode] = useState(false);
  const [method, setMethod] = useState<Method>('totp');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      setCodeError('Enter the code.');
      return;
    }
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      const result = await onSwitch(target.slug, needs ? { method, code } : undefined);
      if (result.status === 'mfa') setAskCode(true);
    } catch (err) {
      if (err instanceof AuthError && err.code === 'mfa-invalid-code') {
        setCodeError('That code is not right, or it was already used. Enter the current code.');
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
    <Card style={{ gap: t.space[3] }}>
      <View testID="switch-organisation">
        <Text variant="title" style={{ fontSize: 16 }}>
          Switch organisation
        </Text>
        <Text muted variant="caption">
          {current ? `You are in ${current.name}. ` : ''}Your other organisations:
        </Text>
      </View>
      {queued > 0 ? (
        <>
          <Banner tone="warning" title={`${queuedSentence(queued)}`} testID="switch-blocked">
            Send them first (Retry now in the queue, or discard what failed), then switch. An action
            is only ever sent to the organisation it was taken in.
          </Banner>
          <Button
            label="Open the queue"
            variant="secondary"
            icon="upload-cloud"
            onPress={onOpenQueue}
            testID="switch-open-queue"
          />
        </>
      ) : (
        <View>
          {others.map((o, i) => (
            <ListItem
              key={o.slug}
              title={o.name}
              subtitle={o.mfa_required ? 'Asks for your authenticator code' : null}
              icon={target?.slug === o.slug ? 'check-circle' : 'briefcase'}
              iconColor={target?.slug === o.slug ? t.colors.success.text : t.colors.violet.text}
              onPress={() => choose(o)}
              accessibilityHint={`Chooses ${o.name}`}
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
            {`This phone signs in to ${target.name}. What it shows and keeps of ${current?.name ?? 'this organisation'} (the scan timings, Home's counts, the stocktake you were in) is cleared; nothing is lost on the server.`}
          </Banner>
          {askCode ? (
            <>
              <Segmented
                label={`Verify for ${target.name} with`}
                options={[
                  { value: 'totp', label: 'Authenticator code' },
                  { value: 'recovery_code', label: 'Recovery code' },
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
                label={method === 'totp' ? 'Authentication code' : 'Recovery code'}
                hint={`The code of your sign-in to ${target.name}`}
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
            label={`Switch to ${target.name}`}
            icon="repeat"
            loading={busy}
            onPress={() => void submit()}
            testID="switch-confirm"
          />
        </View>
      ) : null}
      <Button label="Cancel" variant="ghost" onPress={onClose} testID="switch-cancel" />
    </Card>
  );
}
