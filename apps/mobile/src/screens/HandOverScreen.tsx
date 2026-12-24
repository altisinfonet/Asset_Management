import { ApiError, type TypedClient } from '@axemtra/api-client';
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, View } from 'react-native';
import { useI18n } from '@/i18n';
import { NetworkError } from '@/lib/auth-client';
import { isTransientRefusal } from '@/lib/custody';
import { readAsset } from '@/lib/custody-api';
import { problemOf } from '@/lib/problem';
import {
  confirmHere,
  type ReceiptAnswer,
  type ReceiptAnswerBody,
  type ReceiptConfirmation,
  receiptDetail,
} from '@/lib/receipt-api';
import { CheckboxRow } from '@/ui/controls';
import { Banner, Button, Card, Screen, Text, TextField } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

const NAME_MAX = 200;
const WORDS_MAX = 500;

interface Loaded {
  detail: ReceiptConfirmation;
  /** The hand-over is no longer the asset's current one. */
  ended: boolean;
}

/**
 * The screen turned towards the receiver (ED-109), with the rules of the web's hand-over form: the asset,
 * "I received it" with their typed name, or "This isn't right". The answer is recorded with the
 * signed-in staff account.
 */
export function HandOverScreen({
  api,
  assignmentId,
  staffName,
  canConfirm,
  onBack,
}: {
  api: TypedClient | null;
  assignmentId: string;
  staffName: string;
  /** `asset:checkout`. */
  canConfirm: boolean;
  onBack: () => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [received, setReceived] = useState(false);
  const [name, setName] = useState('');
  const [reporting, setReporting] = useState(false);
  const [words, setWords] = useState('');
  const [errors, setErrors] = useState<{ name?: string; words?: string }>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [sending, setSending] = useState<ReceiptAnswer | null>(null);
  const [done, setDone] = useState(false);
  // One key per answer: the same answer sent again reuses it, a changed one gets a new one.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const live = useRef(true);

  const load = useCallback(async () => {
    try {
      if (!api) throw new NetworkError('offline');
      const detail = await receiptDetail(api, assignmentId);
      // an asset that cannot be read leaves the answer to the server
      const current = await readAsset(api, detail.asset_id).catch(() => null);
      if (!live.current) return;
      setLoadError(null);
      setLoaded({
        detail,
        ended: !!current && current.asset.current_assignment?.assignment_id !== assignmentId,
      });
    } catch (err) {
      if (live.current) setLoadError(err);
    }
  }, [api, assignmentId]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);

  const sentence = (err: unknown): string => {
    if (err instanceof NetworkError) return i18n.t('custody.handOver.offline');
    if (err instanceof ApiError && err.status < 500) {
      const detail = problemOf(err)?.detail;
      if (detail) return detail;
    }
    return err instanceof ApiError
      ? i18n.t('custody.failure.server.body', { status: err.status })
      : i18n.t('custody.failure.generic.body');
  };

  const send = async (answer: ReceiptAnswer) => {
    const typed = name.trim();
    const comment = words.trim();
    const next: typeof errors = {};
    if (!typed) next.name = i18n.t('custody.handOver.required');
    if (answer === 'not_right' && comment.length > WORDS_MAX) {
      next.words = i18n.t('custody.validation.maxCharacters', { max: WORDS_MAX });
    }
    setErrors(next);
    if (!api || Object.keys(next).length > 0) return;
    const body: ReceiptAnswerBody = {
      answer,
      typed_name: typed,
      ...(answer === 'not_right' && comment ? { comment } : {}),
    };
    const signature = JSON.stringify(body);
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: Crypto.randomUUID() };
    }
    setSending(answer);
    setFailure(null);
    try {
      await confirmHere(api, assignmentId, body, attempt.current.key);
      if (live.current) setDone(true);
    } catch (err) {
      // no answer, or one that clears by itself: keep the key; any other refusal ends it
      const keep =
        err instanceof NetworkError ||
        isTransientRefusal(err) ||
        (err instanceof ApiError && err.status >= 500);
      if (!keep) attempt.current = null;
      if (live.current) setFailure(err);
      // answered or ended meanwhile: show that
      await load();
    } finally {
      if (live.current) setSending(null);
    }
  };

  const back = (
    <Button label={i18n.t('custody.handOver.back')} onPress={onBack} testID="handover-back" />
  );
  const title = <Text variant="heading">{i18n.t('custody.handOver.title')}</Text>;

  if (done) {
    return (
      <Screen testID="handover-screen">
        <View style={{ alignItems: 'center', gap: t.space[4], marginTop: t.space[8] }}>
          <Text variant="display" style={{ textAlign: 'center' }}>
            {i18n.t('custody.handOver.thankYou')}
          </Text>
          <Text muted style={{ textAlign: 'center' }}>
            {i18n.t('custody.handOver.thankYouText')}
          </Text>
        </View>
        {back}
      </Screen>
    );
  }

  if (!loaded) {
    return (
      <Screen testID="handover-screen">
        {title}
        {loadError ? (
          <>
            <Banner tone="warning">{sentence(loadError)}</Banner>
            <Button
              label={i18n.t('common.retry')}
              variant="secondary"
              onPress={() => void load()}
              testID="handover-retry"
            />
            {back}
          </>
        ) : (
          <ActivityIndicator
            accessibilityLabel={i18n.t('custody.form.loading')}
            color={t.colors.primary.solid}
          />
        )}
      </Screen>
    );
  }

  const { detail, ended } = loaded;
  const closed = detail.sorted_at
    ? 'sorted'
    : detail.state === 'accepted'
      ? 'confirmed'
      : ended
        ? 'ended'
        : null;
  if (closed) {
    return (
      <Screen testID="handover-screen">
        {title}
        <Banner tone="info">{i18n.t(`custody.handOver.${closed}`)}</Banner>
        {back}
      </Screen>
    );
  }

  const tag = detail.asset.asset_tag;
  const { name: assetName, model_name: model } = detail.asset;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Screen testID="handover-screen">
        <View style={{ alignSelf: 'flex-start' }}>
          <Button
            label={i18n.t('common.back')}
            variant="ghost"
            size="regular"
            onPress={onBack}
            testID="handover-close"
          />
        </View>
        <Text variant="heading">
          {i18n.t('custody.handOver.giving', {
            staff: detail.checked_out_by?.name ?? staffName,
            tag,
          })}
        </Text>
        <Card>
          <Text variant="title" mono>
            {tag}
          </Text>
          {assetName ? <Text>{assetName}</Text> : null}
          {model && model !== assetName ? <Text muted>{model}</Text> : null}
        </Card>
        {failure ? <Banner tone="danger">{sentence(failure)}</Banner> : null}
        {canConfirm ? null : (
          <Banner tone="warning">{i18n.t('custody.handOver.notAllowed')}</Banner>
        )}
        <CheckboxRow
          label={i18n.t('custody.handOver.received', { tag })}
          checked={received}
          onChange={setReceived}
          testID="handover-received"
        />
        <TextField
          label={i18n.t('custody.handOver.yourName')}
          value={name}
          onChangeText={setName}
          maxLength={NAME_MAX}
          autoComplete="off"
          autoCorrect={false}
          error={errors.name ?? null}
          testID="handover-name"
        />
        <Button
          label={i18n.t('custody.handOver.confirm')}
          onPress={() => void send('confirmed')}
          loading={sending === 'confirmed'}
          disabled={!received || !canConfirm || sending !== null}
          testID="handover-confirm"
        />
        {reporting ? (
          <View style={{ gap: t.space[3] }}>
            <TextField
              label={i18n.t('custody.handOver.whatsWrong')}
              value={words}
              onChangeText={setWords}
              multiline
              error={errors.words ?? null}
              testID="handover-words"
            />
            <Text muted variant="caption">
              {i18n.t('custody.handOver.counter', { used: words.length, max: WORDS_MAX })}
            </Text>
            <Button
              label={i18n.t('custody.handOver.send')}
              variant="secondary"
              onPress={() => void send('not_right')}
              loading={sending === 'not_right'}
              disabled={!canConfirm || sending !== null}
              testID="handover-send"
            />
          </View>
        ) : (
          <Button
            label={i18n.t('custody.handOver.notRight')}
            variant="ghost"
            onPress={() => setReporting(true)}
            testID="handover-not-right"
          />
        )}
        <Text muted variant="caption">
          {i18n.t('custody.handOver.recordedWith', { staff: staffName })}
        </Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}
