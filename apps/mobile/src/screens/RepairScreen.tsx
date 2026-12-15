import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useI18n } from '@/i18n';
import { type AssetCard, cardFromResolve, formatDay } from '@/lib/asset-card';
import { dateAfter, today } from '@/lib/custody';
import { type FileUploader, listStatuses, type StatusLabel } from '@/lib/custody-api';
import type { OutboxValue } from '@/lib/outbox-context';
import { type Picture, pickFromGallery, preparePhoto } from '@/lib/photos';
import {
  amountPlaceholder,
  closeBody,
  explainRepairFailure,
  type FieldErrors,
  formatMoney,
  logBody,
  moneyInputValue,
  type Repair,
  RESOLUTION_MAX,
  repairFieldErrors,
  TITLE_MAX,
  validateClose,
  validateLog,
} from '@/lib/repairs';
import { closeDraft, readRepair, repairDraft } from '@/lib/repairs-api';
import { resolveCode } from '@/lib/scan';
import {
  AssetSummary,
  DoneGlow,
  DoneMark,
  SheetHeader,
  SheetScreen,
} from '@/screens/CustodyScreen';
import { Chip, Segmented } from '@/ui/controls';
import { Banner, Button, Screen, Text, TextField } from '@/ui/kit';
import { PhotoField } from '@/ui/PhotoField';
import { useTheme } from '@/ui/theme';
import { usePhotos } from '@/ui/usePhotos';
import { instantDay } from '@/lib/time-zone';

/**
 * MOB-08, the repair log on the phone (M3-FLOW-05; ED-49), the web's **Log a repair** and **Close
 * repair** with their rules. **Log**: the date (today; never in the future), **What happened** (the
 * repair's title), details, the quoted cost in the organisation's currency, the status the asset takes
 * while in repair (the organisation's "undeployable" statuses such as In repair, first one preselected
 * as on the web, or keep its status), photos (uploaded against the asset and moved to the repair). A
 * checked-out asset cannot open a repair (the server's rule; the web has no forced check-in either):
 * check it in first. **Close**: the finishing date, what was done, the final cost, the status the
 * asset goes back to (the one it had before by default, or a ready status), photos; sent with the
 * repair's ETag. Both go through the retry queue with the key made when the sheet opened. Restyled in
 * 0.3.6 (ED-55) with the custody sheet's surface, header, asset row and done check.
 */

type Mode = 'open' | 'close';

type Step =
  | { kind: 'form' }
  | { kind: 'sending' }
  | { kind: 'done'; notes: string[] }
  | { kind: 'queued'; entryId: string; summary: string };

interface Feedback {
  ok(): void;
  warn(): void;
}

const haptics: Feedback = {
  ok: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warn: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
};

export function RepairScreen({
  api,
  mode,
  code,
  repairId,
  start,
  currency,
  outbox,
  uploader,
  onClose,
  feedback = haptics,
  pickPicture = pickFromGallery,
  prepare = preparePhoto,
  takePicture,
}: {
  api: TypedClient | null;
  mode: Mode;
  /** The label code (or tag) of the asset. */
  code: string;
  /** The repair being closed. */
  repairId?: string | null;
  start?: AssetCard;
  /** The organisation's currency (`Me.tenant.base_currency`). */
  currency: string;
  outbox: OutboxValue;
  uploader: FileUploader;
  onClose: () => void;
  feedback?: Feedback;
  pickPicture?: () => Promise<Picture | null>;
  prepare?: typeof preparePhoto;
  takePicture?: () => Promise<Picture | null>;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [card, setCard] = useState<AssetCard | null>(start ?? null);
  const [statuses, setStatuses] = useState<StatusLabel[]>([]);
  const [repair, setRepair] = useState<{ repair: Repair; etag: string | null } | null>(null);
  const [loadFailed, setLoadFailed] = useState<false | 'offline' | 'missing'>(false);
  /** The asset (and repair) were read again; offline, the sheet works from the card it came from. */
  const [fresh, setFresh] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [failure, setFailure] = useState<{
    title: string;
    body: string;
    conflict?: boolean;
  } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const key = useRef(Crypto.randomUUID());
  const live = useRef(true);

  // the form (the web dialog's fields)
  const [date, setDate] = useState(today());
  const [what, setWhat] = useState('');
  const [details, setDetails] = useState('');
  const [cost, setCost] = useState('');
  const [statusId, setStatusId] = useState('');
  const statusTouched = useRef(false);

  const photos = usePhotos({
    api,
    uploader,
    assetId: card?.id ?? null,
    ownsFile: outbox.ownsFile,
    prepare,
  });

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!api) {
      setLoadFailed('offline');
      return;
    }
    const outcome = await resolveCode(api, code);
    if (!live.current) return;
    if (outcome.kind !== 'asset') {
      setLoadFailed(outcome.kind === 'offline' ? 'offline' : 'missing');
      return;
    }
    setCard(cardFromResolve(outcome.result));
    const list = await listStatuses(api);
    if (!live.current) return;
    setStatuses(list);
    if (mode === 'close' && repairId) {
      try {
        const read = await readRepair(api, repairId);
        if (!live.current) return;
        setRepair(read);
        setCost((c) => c || moneyInputValue(read.repair.cost));
        if (!statusTouched.current) setStatusId(read.repair.restore_status_id ?? '');
      } catch {
        setLoadFailed('missing');
        return;
      }
    } else if (!statusTouched.current) {
      setStatusId(list.find((s) => s.state_type === 'undeployable')?.id ?? '');
    }
    setLoadFailed(false);
    setFresh(true);
  }, [api, code, mode, repairId]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = mode === 'close' ? (repair?.repair.cost?.currency ?? currency) : currency;

  const submit = async () => {
    if (!card) return;
    setFailure(null);
    const local =
      mode === 'open'
        ? validateLog({ date, what, details, cost, statusId }, money)
        : validateClose(
            { date, resolution: details, cost, statusId },
            money,
            repair?.repair.reported_at,
          );
    setErrors(local);
    if (Object.keys(local).length > 0) {
      feedback.warn();
      return;
    }
    const asset = { id: card.id, tag: card.tag, labelCode: card.labelCode };
    const draft =
      mode === 'open'
        ? repairDraft({
            asset,
            body: logBody(card.id, { date, what, details, cost, statusId }, money),
            key: key.current,
            photos: photos.sendable(),
          })
        : closeDraft({
            asset,
            repair: { id: repair!.repair.id, title: repair!.repair.title },
            etag: repair!.etag,
            body: closeBody({ date, resolution: details, cost, statusId }, money),
            key: key.current,
            photos: photos.sendable(),
          });
    setStep({ kind: 'sending' });
    let outcome;
    try {
      outcome = await outbox.submit(draft);
    } catch (err) {
      setStep({ kind: 'form' });
      setFailure(explainRepairFailure(err));
      return;
    }
    if (!live.current) return;
    if (outcome.status === 'done') {
      feedback.ok();
      setStep({ kind: 'done', notes: outcome.notes });
      return;
    }
    if (outcome.status === 'queued') {
      feedback.warn();
      setStep({ kind: 'queued', entryId: outcome.entry.id, summary: draft.summary });
      return;
    }
    feedback.warn();
    key.current = Crypto.randomUUID();
    const explained = explainRepairFailure(outcome.error);
    if (explained.conflict) await load();
    setErrors(repairFieldErrors(outcome.error));
    setFailure(explained);
    setStep({ kind: 'form' });
  };

  const header = (
    <SheetHeader
      title={mode === 'open' ? i18n.t('repairs.title.open') : i18n.t('repairs.title.close')}
      tag={card?.tag ?? code}
      onCancel={onClose}
      cancelTestID="repair-cancel"
      titleTestID="repair-title"
    />
  );

  if (step.kind === 'done') {
    return (
      <Screen testID="repair-done">
        <View style={{ alignItems: 'center', gap: t.space[5], marginTop: t.space[8] }}>
          <DoneGlow />
          <DoneMark />
          <View style={{ alignItems: 'center', gap: t.space[2] }}>
            <Text variant="display" testID="repair-done-title" style={{ textAlign: 'center' }}>
              {mode === 'open' ? i18n.t('repairs.done.logged') : i18n.t('repairs.done.closed')}
            </Text>
            <Text testID="repair-done-line" style={{ textAlign: 'center' }}>
              {mode === 'open'
                ? i18n.t('repairs.done.loggedFor', { tag: card?.tag ?? code })
                : i18n.t('repairs.done.closedLine', { tag: card?.tag ?? code })}
            </Text>
          </View>
        </View>
        {step.notes.map((n) => (
          <Banner key={n} tone="warning">
            {n}
          </Banner>
        ))}
        {photos.photos.some((p) => p.status === 'scanning') ? (
          <Text muted>{i18n.t('repairs.done.scanning')}</Text>
        ) : null}
        <View style={{ flexGrow: 1 }} />
        <Button label={i18n.t('common.done')} onPress={onClose} testID="repair-close-done" />
      </Screen>
    );
  }

  if (step.kind === 'queued') {
    const entry = outbox.snapshot.entries.find((e) => e.id === step.entryId);
    return (
      <Screen testID="repair-queued">
        {!entry ? (
          <Banner tone="success" title={i18n.t('repairs.queued.sent')} testID="repair-queued-sent">
            {i18n.t('repairs.queued.sentLine', { summary: step.summary })}
          </Banner>
        ) : entry.state === 'failed' ? (
          <Banner tone="danger" title={entry.error?.title ?? i18n.t('repairs.queued.failed')}>
            {entry.error?.body ?? ''}
          </Banner>
        ) : (
          <Banner
            tone="warning"
            title={i18n.t('common.offline.title')}
            icon="wifi-off"
            testID="repair-queued-banner"
          >
            {i18n.t('repairs.queued.waiting', { summary: step.summary })}
          </Banner>
        )}
        {entry && entry.state !== 'failed' ? (
          <Button
            label={i18n.t('common.retryNow')}
            variant="secondary"
            icon="refresh-cw"
            onPress={() => void outbox.drain()}
            loading={outbox.snapshot.draining}
            testID="repair-retry"
          />
        ) : null}
        <View style={{ flexGrow: 1 }} />
        <Button
          label={i18n.t('common.done')}
          variant="secondary"
          onPress={onClose}
          testID="repair-close-done"
        />
      </Screen>
    );
  }

  if (!card || (!fresh && loadFailed !== 'offline') || (mode === 'close' && !repair)) {
    return (
      <SheetScreen testID="repair-screen">
        {header}
        {loadFailed === 'offline' ? (
          <Banner tone="warning" title={i18n.t('repairs.offline.title')} testID="repair-offline">
            {mode === 'close' ? i18n.t('repairs.offline.close') : i18n.t('repairs.offline.open')}
          </Banner>
        ) : loadFailed ? (
          <Banner tone="warning" title={i18n.t('repairs.missing.title')} testID="repair-missing">
            {i18n.t('repairs.missing.body')}
          </Banner>
        ) : (
          <ActivityIndicator
            accessibilityLabel={i18n.t('repairs.loading')}
            color={t.colors.primary.solid}
          />
        )}
      </SheetScreen>
    );
  }

  const canOpen = mode === 'close' || card.allowed.includes('open_repair');
  const inRepair = statuses.filter((s) => s.state_type === 'undeployable');
  const ready = statuses.filter((s) => s.state_type === 'deployable');
  const sending = step.kind === 'sending';

  return (
    <SheetScreen testID="repair-screen">
      {header}
      <AssetSummary
        card={card}
        icon="tool"
        badge={false}
        line={
          <>
            {card.status ? (
              <Text variant="caption" muted>
                {i18n.t('repairs.status', { name: card.status.name })}
              </Text>
            ) : null}
            {mode === 'close' && repair ? (
              <Text variant="caption" muted testID="repair-what">
                {repair.repair.cost
                  ? i18n.t('repairs.summaryQuoted', {
                      title: repair.repair.title,
                      date: formatDay(instantDay(repair.repair.reported_at)),
                      cost: formatMoney(repair.repair.cost),
                    })
                  : i18n.t('repairs.summary', {
                      title: repair.repair.title,
                      date: formatDay(instantDay(repair.repair.reported_at)),
                    })}
              </Text>
            ) : null}
          </>
        }
      />

      {failure ? (
        <Banner
          tone={failure.conflict ? 'warning' : 'danger'}
          title={failure.title}
          testID="repair-error"
        >
          {failure.body}
        </Banner>
      ) : null}

      {!canOpen ? (
        <>
          <Banner
            tone="info"
            title={i18n.t('repairs.notPossible.title')}
            testID="repair-not-allowed"
          >
            {card.holder
              ? i18n.t('repairs.notPossible.checkedOut', { tag: card.tag, name: card.holder.name })
              : i18n.t('repairs.notPossible.cannot')}
          </Banner>
          <Button
            label={i18n.t('repairs.notPossible.back')}
            variant="secondary"
            onPress={onClose}
            testID="repair-back"
          />
        </>
      ) : (
        <>
          <TextField
            label={
              mode === 'open' ? i18n.t('repairs.form.date') : i18n.t('repairs.form.finishedOn')
            }
            hint={i18n.t('repairs.form.dateHint')}
            value={date}
            onChangeText={setDate}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            error={errors.reported_at ?? errors.completed_at ?? null}
            testID="repair-date"
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <Chip
              label={i18n.t('repairs.form.today')}
              selected={date === today()}
              onPress={() => setDate(today())}
              testID="repair-date-today"
            />
            <Chip
              label={i18n.t('repairs.form.yesterday')}
              selected={date === dateAfter({ days: -1 })}
              onPress={() => setDate(dateAfter({ days: -1 }))}
              testID="repair-date-yesterday"
            />
          </View>
          {mode === 'open' ? (
            <TextField
              label={i18n.t('repairs.form.what')}
              hint={i18n.t('repairs.form.whatHint')}
              value={what}
              onChangeText={setWhat}
              maxLength={TITLE_MAX}
              error={errors.title ?? null}
              testID="repair-what-field"
            />
          ) : null}
          <TextField
            label={
              mode === 'open' ? i18n.t('repairs.form.details') : i18n.t('repairs.form.resolution')
            }
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={mode === 'open' ? 10_000 : RESOLUTION_MAX}
            error={errors.description ?? errors.resolution_notes ?? null}
            testID="repair-details"
          />
          <TextField
            label={
              mode === 'open' ? i18n.t('repairs.form.quotedCost') : i18n.t('repairs.form.finalCost')
            }
            hint={
              mode === 'open'
                ? i18n.t('repairs.form.costHintOpen', { currency: money })
                : i18n.t('repairs.form.costHint', { currency: money })
            }
            value={cost}
            onChangeText={setCost}
            keyboardType="decimal-pad"
            placeholder={amountPlaceholder(money)}
            error={errors.cost ?? null}
            testID="repair-cost"
          />
          {mode === 'open' && inRepair.length > 0 ? (
            <Segmented
              label={i18n.t('repairs.form.statusWhile')}
              options={[
                ...inRepair.map((s) => ({ value: s.id, label: s.name })),
                { value: '', label: i18n.t('repairs.form.keepStatus') },
              ]}
              value={statusId}
              onChange={(v) => {
                statusTouched.current = true;
                setStatusId(v);
              }}
              testID="repair-status"
            />
          ) : null}
          {mode === 'close' ? (
            <Segmented
              label={i18n.t('repairs.form.statusWhenDone')}
              options={[
                { value: '', label: i18n.t('repairs.form.statusBefore') },
                ...ready.map((s) => ({ value: s.id, label: s.name })),
              ]}
              value={statusId}
              onChange={(v) => {
                statusTouched.current = true;
                setStatusId(v);
              }}
              testID="repair-status"
            />
          ) : null}
          <PhotoField
            photos={photos.photos}
            max={3}
            onTake={(p) => void photos.add(p)}
            onPick={() => void pickPicture().then(photos.add)}
            onRemove={photos.remove}
            onRetry={photos.retry}
            {...(takePicture ? { takePicture } : {})}
          />
          {photos.uploading || photos.busy ? (
            <Text muted testID="repair-waiting-photo">
              {i18n.t('repairs.form.waitingPhoto')}
            </Text>
          ) : null}
          <View style={{ flexGrow: 1 }} />
          <Button
            label={
              sending
                ? i18n.t('repairs.form.saving')
                : mode === 'open'
                  ? i18n.t('repairs.form.save')
                  : i18n.t('repairs.form.close')
            }
            onPress={() => void submit()}
            loading={sending}
            disabled={photos.uploading || photos.busy}
            testID="repair-submit"
          />
        </>
      )}
    </SheetScreen>
  );
}
