import type { TypedClient } from '@axemtra/api-client';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text as RNText,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { type AssetCard, cardFromResolve, formatDay, stateTone } from '@/lib/asset-card';
import {
  asksConfirmation,
  CONDITION_LABELS,
  CONDITIONS,
  type Condition,
  checkinBody,
  checkoutBody,
  type CustodyBody,
  type CustodyKind,
  custodyActions,
  defaultReturn,
  describeAction,
  doneTitle,
  type Explained,
  explainFailure,
  type FieldErrors,
  mayNeedRepair,
  NOTE_MAX,
  PHOTO_MAX,
  REASON_MAX,
  type ReceiverSetting,
  returnPresets,
  type Target,
  type TargetType,
  TITLES,
  transferBody,
  UNDO_SECONDS,
  undoFailureText,
  validateCheckin,
  validateCheckout,
  validateTransfer,
} from '@/lib/custody';
import {
  type Choice,
  type CustodyDone,
  custodySettings,
  type FileUploader,
  locationName,
  PhotoError,
  readAsset,
  scanStatus,
  searchAssets,
  searchLocations,
  searchPeople,
  type StatusLabel,
  listStatuses,
  undoCustody,
  uploadPhoto,
} from '@/lib/custody-api';
import type { OutboxValue } from '@/lib/outbox-context';
import { removeFile } from '@/lib/outbox-files';
import { type Picture, pickFromGallery, preparePhoto } from '@/lib/photos';
import { rememberedReceiverSetting, rememberReceiverSetting } from '@/lib/receiver-setting';
import type { Repair } from '@/lib/repairs';
import { openRepairOf } from '@/lib/repairs-api';
import { resolveCode } from '@/lib/scan';
import { type KeyValueStore, secureStore } from '@/lib/storage';
import { instantDay } from '@/lib/time-zone';
import { CheckboxRow, Chip, Segmented } from '@/ui/controls';
import {
  Avatar,
  alpha,
  Badge,
  Banner,
  badgeColors,
  Button,
  Card,
  Icon,
  type IconName,
  IconTile,
  Screen,
  Text,
  TextField,
} from '@/ui/kit';
import { PhotoField, type SheetPhoto } from '@/ui/PhotoField';
import { SearchPicker } from '@/ui/SearchPicker';
import { useTheme } from '@/ui/theme';
import { useI18n } from '@/i18n';

/**
 * MOB-04 (check-out), MOB-05 (check-in) and transfer (M3-FLOW-01, M3-FLOW-02; ED-47): one screen in
 * three steps. **Form**: the web dialog's fields, defaults and validation; the asset is read again
 * when it opens (its current holder and ETag). **Sending**: the action goes through the retry queue
 * with the `Idempotency-Key` made when this screen opened (reused by every retry) and `If-Match` with
 * the asset's ETag. **Done**: the result, **Undo** for 10 seconds (ED-23), **Scan next**, **Done**; or,
 * when no answer came back, "Saved, will retry" with **Retry now**. A conflict (`409`, `412`) reloads
 * the asset and says what changed. Restyled in 0.3.6 to the dark redesign (ED-55): the sheet surface,
 * condition tiles, the "Needs a repair?" section, the done state's check and the Undo countdown pill.
 */

type Step =
  | { kind: 'form' }
  | { kind: 'sending' }
  | {
      kind: 'done';
      done: CustodyDone;
      summary: string;
      notes: string[];
      at: number;
      /** The person it went to (the "confirm now" button names them). */
      receiver: string | null;
    }
  /** `asked`: the queued request asks the receiver to confirm. */
  | { kind: 'queued'; entryId: string; summary: string; asked: boolean };

interface Context {
  card: AssetCard;
  etag: string | null;
  statuses: StatusLabel[];
  defaultDays: number | null;
  /** ED-109: whom to ask, as read when the sheet opened; null = unknown. */
  receiver: ReceiverSetting | null;
  /** The server answered the setting; false: the remembered one stands in (ED-109). */
  receiverRead: boolean;
  categoryId: string | null;
  locationLabel: string | null;
  /** The asset could not be read again (offline): the form works from the card. */
  stale: boolean;
}

interface Feedback {
  found(): void;
  warn(): void;
}

const haptics: Feedback = {
  found: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warn: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
};

const TARGET_TYPES: TargetType[] = ['person', 'location', 'asset'];

/** The ids the quick-chip test IDs use, in the order of `returnPresets()` (kept apart from the shown words). */
const PRESET_IDS = ['tomorrow', 'in-a-week', 'in-a-month', 'no-date'];

export function CustodyScreen({
  api,
  kind,
  code,
  start,
  outbox,
  uploader,
  onClose,
  onScanNext,
  onLogRepair,
  onConfirmNow,
  canReadRepairs = false,
  feedback = haptics,
  store = secureStore,
  pickPicture = pickFromGallery,
  prepare = preparePhoto,
  takePicture,
  clock = Date.now,
}: {
  api: TypedClient | null;
  kind: CustodyKind;
  /** The label code (or tag) of the asset. */
  code: string;
  /** The card the sheet was opened from. */
  start?: AssetCard;
  outbox: OutboxValue;
  uploader: FileUploader;
  onClose: () => void;
  onScanNext: () => void;
  /** Roles that manage repairs: after a Poor or Damaged check-in, open the repair sheet (0.3.4). */
  onLogRepair?: () => void;
  /** `asset:checkout`: after a hand-over that waits for the receiver, open the hand-over screen. */
  onConfirmNow?: (assignmentId: string) => void;
  /** `repair:read`: a check-out warns when the asset has an open repair (AT-014). */
  canReadRepairs?: boolean;
  feedback?: Feedback;
  /** Where the last read "ask the receiver" setting is kept (ED-109). */
  store?: KeyValueStore;
  pickPicture?: () => Promise<Picture | null>;
  prepare?: typeof preparePhoto;
  takePicture?: () => Promise<Picture | null>;
  clock?: () => number;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [ctx, setCtx] = useState<Context | null>(
    start
      ? {
          card: start,
          etag: start.etag ?? null,
          statuses: [],
          defaultDays: null,
          receiver: null,
          receiverRead: false,
          categoryId: null,
          locationLabel: start.location ?? null,
          stale: true,
        }
      : null,
  );
  const [loadFailed, setLoadFailed] = useState<false | 'offline' | 'missing'>(false);
  const [openRepair, setOpenRepair] = useState<Repair | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [failure, setFailure] = useState<Explained | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const live = useRef(true);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  // The retry key of this action: made when the sheet opens, reused by every retry of the same
  // request (the queue keeps it), replaced only after the server refused the request.
  const key = useRef(Crypto.randomUUID());

  // ---- form state (the web dialog's fields)
  const [targetType, setTargetType] = useState<TargetType>('person');
  const [target, setTarget] = useState<Choice | null>(null);
  const [expected, setExpected] = useState('');
  const appliedDefault = useRef(false);
  const [statusId, setStatusId] = useState('');
  const [condition, setCondition] = useState<Condition | ''>('');
  const [location, setLocation] = useState<Choice | null>(null);
  const locationTouched = useRef(false);
  const [toLocation, setToLocation] = useState<Choice | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  // null: the tick box follows the organisation's setting until it is touched
  const [askChoice, setAskChoice] = useState<boolean | null>(null);
  // undefined while being read from the phone
  const [remembered, setRemembered] = useState<ReceiverSetting | null | undefined>(undefined);
  useEffect(() => {
    void rememberedReceiverSetting(store).then((value) => {
      if (live.current) setRemembered(value);
    });
  }, [store]);
  const [photos, setPhotos] = useState<SheetPhoto[]>([]);
  const photosRef = useRef<
    Array<SheetPhoto & { upload: Awaited<ReturnType<typeof preparePhoto>> | null }>
  >([]);
  const [busyPhoto, setBusyPhoto] = useState(false);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      for (const timer of timers.current) clearTimeout(timer);
      // Photos this sheet made and no queued action holds are deleted with the sheet.
      for (const p of photosRef.current) {
        if (p.upload && !outbox.ownsFile(p.upload.uri)) void removeFile(p.upload.uri);
      }
    };
  }, []);

  /** Reads the asset again: what the server allows now, its holder and ETag. */
  const load = useCallback(async (): Promise<Context | null> => {
    if (!api) return null;
    const outcome = await resolveCode(api, code);
    if (outcome.kind !== 'asset') {
      // Offline: the form works from the card it was opened from (if any).
      if (live.current) setLoadFailed(outcome.kind === 'offline' ? 'offline' : 'missing');
      return null;
    }
    const base = cardFromResolve(outcome.result);
    let etag: string | null = null;
    let locationText: string | null = null;
    try {
      const fresh = await readAsset(api, base.id);
      etag = fresh.etag ?? null;
      const expanded = (fresh.asset.expanded ?? {}) as { location?: { name?: string } | null };
      locationText = expanded.location?.name ?? null;
    } catch {
      etag = null;
    }
    if (!locationText && base.locationId) locationText = await locationName(api, base.locationId);
    const [statuses, settings, repair] = await Promise.all([
      listStatuses(api),
      kind === 'checkin'
        ? Promise.resolve({ defaultDays: null, receiver: null, read: false })
        : custodySettings(api),
      kind === 'checkout' && canReadRepairs ? openRepairOf(api, base.id) : Promise.resolve(null),
    ]);
    if (live.current) setOpenRepair(repair);
    const next: Context = {
      card: { ...base, etag },
      etag,
      statuses,
      defaultDays: settings.defaultDays,
      receiver: settings.receiver,
      receiverRead: settings.read,
      categoryId: outcome.result.asset.category_id ?? null,
      locationLabel: locationText,
      stale: false,
    };
    // only while the sheet is open: a sign-out closes it, and must stay the last word on the store
    if (live.current && settings.read) void rememberReceiverSetting(store, settings.receiver);
    if (live.current) {
      setCtx(next);
      setLoadFailed(false);
    }
    return next;
  }, [api, code, kind, canReadRepairs, store]);

  useEffect(() => {
    void load();
  }, [load]);

  // Defaults once the asset is known: the expected return (organisation default) and "Location now".
  useEffect(() => {
    if (!ctx) return;
    if (!appliedDefault.current && kind !== 'checkin' && ctx.defaultDays) {
      appliedDefault.current = true;
      setExpected((v) => v || defaultReturn(ctx.defaultDays));
    }
    if (kind === 'checkin' && !locationTouched.current && ctx.card.locationId) {
      setLocation({
        id: ctx.card.locationId,
        label: ctx.locationLabel ?? i18n.t('custody.form.currentLocation'),
      });
    }
  }, [ctx, kind]);

  // ---- photos

  const updatePhoto = (id: string, patch: Partial<SheetPhoto>) => {
    photosRef.current = photosRef.current.map((p) => (p.id === id ? { ...p, ...patch } : p));
    if (live.current) setPhotos(photosRef.current.map(({ upload: _u, ...p }) => p));
  };

  const startUpload = async (id: string) => {
    const row = photosRef.current.find((p) => p.id === id);
    if (!row?.upload || !api || !ctx) return;
    updatePhoto(id, { status: 'uploading', progress: 0 });
    try {
      const attachment = await uploadPhoto(api, uploader, ctx.card.id, row.upload, (f) =>
        updatePhoto(id, { progress: f }),
      );
      updatePhoto(id, { status: 'scanning', attachmentId: attachment.id });
      // The scan runs in the background; the action does not wait for it.
      for (let i = 0; i < 40 && live.current; i++) {
        await new Promise<void>((r) => {
          const timer = setTimeout(() => {
            timers.current.delete(timer);
            r();
          }, 1500);
          timers.current.add(timer);
        });
        if (!live.current) return;
        const status = await scanStatus(api, attachment.id);
        if (status === 'clean') {
          updatePhoto(id, { status: 'ready' });
          return;
        }
        if (status === 'infected' || status === 'error') {
          updatePhoto(id, { status: 'rejected' });
          return;
        }
      }
    } catch (err) {
      if (err instanceof PhotoError && err.reason === 'network') {
        updatePhoto(id, { status: 'later' });
      } else if (err instanceof PhotoError && err.reason === 'rejected') {
        updatePhoto(id, { status: 'rejected' });
      } else {
        updatePhoto(id, {
          status: 'failed',
          error: err instanceof Error ? err.message : undefined,
        });
      }
    }
  };

  const addPicture = async (picture: Picture | null) => {
    if (!picture) return;
    const id = Crypto.randomUUID();
    photosRef.current = [
      ...photosRef.current,
      { id, uri: picture.uri, status: 'preparing', progress: 0, attachmentId: null, upload: null },
    ];
    setPhotos(photosRef.current.map(({ upload: _u, ...p }) => p));
    setBusyPhoto(true);
    try {
      const prepared = await prepare(picture);
      photosRef.current = photosRef.current.map((p) =>
        p.id === id ? { ...p, uri: prepared.uri, upload: prepared } : p,
      );
      updatePhoto(id, { uri: prepared.uri });
      void startUpload(id);
    } catch {
      updatePhoto(id, { status: 'failed', error: i18n.t('photos.error.unreadable') });
    } finally {
      if (live.current) setBusyPhoto(false);
    }
  };

  const removePhoto = (id: string) => {
    const row = photosRef.current.find((p) => p.id === id);
    photosRef.current = photosRef.current.filter((p) => p.id !== id);
    setPhotos(photosRef.current.map(({ upload: _u, ...p }) => p));
    if (row?.upload && !outbox.ownsFile(row.upload.uri)) void removeFile(row.upload.uri);
  };

  // ---- submit

  const uploading = photos.some((p) => p.status === 'preparing' || p.status === 'uploading');

  const holderId = ctx?.card.holder?.id ?? null;
  const targetValue = (): Target | null =>
    target ? { type: targetType, id: target.id, label: target.label } : null;

  // ED-109: without a live answer, the setting the phone read last. An offline card does not know the
  // category, so a by-category setting then asks (the safer side of a setting that asks).
  const receiverSetting = ctx?.receiverRead ? ctx.receiver : remembered;
  const askDefault =
    ctx?.stale && receiverSetting?.mode === 'categories'
      ? true
      : asksConfirmation(receiverSetting, ctx?.categoryId ?? null);
  const askToConfirm = askChoice ?? askDefault;
  // nothing to go by at all: say so (not while the live read may still answer)
  const settingUnknown =
    !!ctx &&
    !ctx.receiverRead &&
    remembered === null &&
    (!ctx.stale || !api || loadFailed === 'offline');

  const submit = async () => {
    if (!ctx) return;
    setFailure(null);
    let local: FieldErrors;
    let body: CustodyBody;
    let targetLabel: string | null = null;
    if (kind === 'checkout') {
      const form = {
        target: targetValue(),
        expectedReturn: expected.trim(),
        statusId,
        note,
        askToConfirm,
      };
      local = validateCheckout(form);
      body = Object.keys(local).length === 0 ? checkoutBody(form) : ({} as CustodyBody);
      targetLabel = target?.label ?? null;
    } else if (kind === 'checkin') {
      const form = {
        condition,
        statusId,
        locationId: location && location.id !== ctx.card.locationId ? location.id : '',
        note,
      };
      local = validateCheckin(form);
      body = checkinBody(form);
    } else {
      const form = {
        target: targetValue(),
        toLocationId: toLocation?.id ?? '',
        expectedReturn: expected.trim(),
        reason,
        note,
        askToConfirm,
      };
      local = validateTransfer(form, holderId);
      body = Object.keys(local).length === 0 ? transferBody(form) : ({} as CustodyBody);
      targetLabel = target?.label ?? null;
    }
    setErrors(local);
    if (Object.keys(local).length > 0) {
      feedback.warn();
      return;
    }
    const sendable = photosRef.current.filter(
      (p) => p.upload && p.status !== 'failed' && p.status !== 'rejected',
    );
    const summary = describeAction(kind, ctx.card.tag, targetLabel);
    setStep({ kind: 'sending' });
    let outcome;
    try {
      outcome = await outbox.submit({
        kind,
        assetId: ctx.card.id,
        assetTag: ctx.card.tag,
        labelCode: ctx.card.labelCode,
        summary,
        body,
        key: key.current,
        ifMatch: ctx.etag,
        photos: sendable.map((p) => ({ ...p.upload!, attachmentId: p.attachmentId })),
      });
    } catch (err) {
      setStep({ kind: 'form' });
      setFailure(explainFailure(err));
      return;
    }
    if (!live.current) return;
    if (outcome.status === 'done') {
      feedback.found();
      if (kind !== 'checkin' && targetType === 'person' && target) {
        void outbox.rememberPerson({ id: target.id, label: target.label });
      }
      setStep({
        kind: 'done',
        done: outcome.done as CustodyDone,
        summary,
        notes: outcome.notes,
        at: clock(),
        receiver: targetType === 'person' ? (target?.label ?? null) : null,
      });
      return;
    }
    if (outcome.status === 'queued') {
      feedback.warn();
      setStep({
        kind: 'queued',
        entryId: outcome.entry.id,
        summary,
        asked: 'acceptance_required' in body && body.acceptance_required === true,
      });
      return;
    }
    // Refused: nothing was applied. A new key for the corrected request; reload on a conflict.
    feedback.warn();
    key.current = Crypto.randomUUID();
    for (const p of outcome.photos ?? []) {
      const row = photosRef.current.find((r) => r.upload?.uri === p.uri);
      if (row && p.attachmentId && !row.attachmentId)
        updatePhoto(row.id, { attachmentId: p.attachmentId, status: 'scanning' });
    }
    let explained = explainFailure(outcome.error);
    if (explained.conflict) {
      const fresh = await load();
      explained = explainFailure(outcome.error, fresh?.card.holder?.name ?? null);
    }
    setErrors(explained.fields);
    setFailure(explained);
    setStep({ kind: 'form' });
  };

  // ---- render

  if (step.kind === 'done' && ctx) {
    return (
      <DoneView
        api={api}
        kind={kind}
        card={ctx.card}
        step={step}
        photos={photos}
        clock={clock}
        onScanNext={onScanNext}
        onClose={onClose}
        {...(onConfirmNow ? { onConfirmNow } : {})}
        {...(kind === 'checkin' && mayNeedRepair(condition) && onLogRepair ? { onLogRepair } : {})}
      />
    );
  }

  if (step.kind === 'queued') {
    return <QueuedView outbox={outbox} step={step} onScanNext={onScanNext} onClose={onClose} />;
  }

  const header = (
    <SheetHeader
      title={TITLES[kind]}
      tag={ctx?.card.tag ?? code}
      onCancel={onClose}
      cancelTestID="custody-cancel"
      titleTestID="custody-title"
    />
  );

  if (!ctx) {
    return (
      <SheetScreen testID="custody-screen">
        {header}
        {loadFailed === 'offline' ? (
          <Banner tone="warning" title={i18n.t('custody.form.loadOffline.title')}>
            {i18n.t('custody.form.loadOffline.body')}
          </Banner>
        ) : loadFailed ? (
          <Banner tone="warning" title={i18n.t('custody.form.loadMissing.title')}>
            {i18n.t('custody.form.loadMissing.body')}
          </Banner>
        ) : (
          <View style={{ alignItems: 'center', gap: t.space[2] }}>
            <ActivityIndicator
              accessibilityLabel={i18n.t('custody.form.loadingLabel')}
              color={t.colors.primary.solid}
            />
            <Text muted>{i18n.t('custody.form.loading')}</Text>
          </View>
        )}
      </SheetScreen>
    );
  }

  const card = ctx.card;
  const allowedNow = custodyActions(card.allowed).includes(kind);
  const deployed = ctx.statuses.filter((s) => s.state_type === 'deployed');
  const returnable = ctx.statuses.filter((s) =>
    ['deployable', 'pending', 'undeployable'].includes(s.state_type),
  );
  const sending = step.kind === 'sending';
  const recent: Choice[] = outbox.recentPeople().map((p) => ({ id: p.id, label: p.label }));
  const search =
    targetType === 'person'
      ? (q: string) => (api ? searchPeople(api, q) : Promise.reject(new Error('offline')))
      : targetType === 'location'
        ? (q: string) => (api ? searchLocations(api, q) : Promise.reject(new Error('offline')))
        : (q: string) =>
            api ? searchAssets(api, q, card.id) : Promise.reject(new Error('offline'));

  const targetPicker = (legend: string) => (
    <View style={{ gap: t.space[3] }}>
      <Segmented
        label={legend}
        options={TARGET_TYPES.map((value) => ({
          value,
          label: i18n.t(`custody.form.targetTypes.${value}`),
        }))}
        value={targetType}
        onChange={(v) => {
          setTargetType(v);
          setTarget(null);
        }}
        testID="custody-target-type"
      />
      <SearchPicker
        key={targetType}
        label={i18n.t(`custody.form.targetTypes.${targetType}`)}
        value={target}
        onChange={setTarget}
        search={search}
        recent={targetType === 'person' ? recent : []}
        placeholder={i18n.t(`custody.form.targetSearch.${targetType}`)}
        icon={TARGET_ICONS[targetType]}
        error={errors.target ?? errors.person_id ?? errors.location_id ?? errors.target_asset_id}
        testID="custody-target"
      />
      {targetType === 'person' && target ? (
        <CheckboxRow
          label={i18n.t('custody.receipt.ask', { name: target.label })}
          checked={askToConfirm}
          onChange={setAskChoice}
          testID="custody-ask"
        />
      ) : null}
      {targetType === 'person' && target && settingUnknown && !askToConfirm ? (
        <Text variant="caption" muted testID="custody-ask-unknown">
          {i18n.t('custody.receipt.settingUnknown', { name: target.label })}
        </Text>
      ) : null}
    </View>
  );

  const returnDate = (
    <View style={{ gap: t.space[2] }}>
      <TextField
        label={i18n.t('custody.form.expectedReturn.label')}
        hint={i18n.t('custody.form.expectedReturn.hint')}
        value={expected}
        onChangeText={setExpected}
        placeholder={i18n.t('custody.form.expectedReturn.placeholder')}
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        error={errors.expected_return ?? null}
        testID="custody-return"
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
        {returnPresets().map((p, i) => (
          <Chip
            key={PRESET_IDS[i]}
            label={p.label}
            selected={expected === p.value}
            onPress={() => setExpected(p.value)}
            testID={`custody-return-${PRESET_IDS[i]}`}
          />
        ))}
      </View>
      {expected ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          <Icon name="calendar" size={16} color={t.colors.muted} />
          <Text variant="caption" style={{ ...t.font.semibold }}>
            {i18n.t('custody.form.expectedReturn.due', { date: formatDay(expected) })}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const noteField = (
    <TextField
      label={i18n.t('custody.form.notes')}
      value={note}
      onChangeText={setNote}
      multiline
      maxLength={NOTE_MAX}
      error={errors.note ?? null}
      testID="custody-note"
    />
  );

  const photoField = (
    <PhotoField
      photos={photos}
      max={PHOTO_MAX}
      onTake={(p) => void addPicture(p)}
      onPick={() => void pickPicture().then(addPicture)}
      onRemove={removePhoto}
      onRetry={(id) => void startUpload(id)}
      {...(takePicture ? { takePicture } : {})}
    />
  );

  return (
    <SheetScreen testID="custody-screen">
      {header}

      <AssetSummary
        card={card}
        line={
          card.holder ? (
            <Text variant="caption" muted testID="custody-holder">
              {i18n.t('custody.form.from', { name: card.holder.name })}
            </Text>
          ) : ctx.locationLabel ? (
            <Text variant="caption" muted>
              {ctx.locationLabel}
            </Text>
          ) : null
        }
      />

      {ctx.stale && (!api || loadFailed === 'offline') ? (
        <Banner tone="warning" title={i18n.t('custody.form.stale.title')}>
          {i18n.t('custody.form.stale.body')}
        </Banner>
      ) : null}

      {failure ? (
        <Banner
          tone={failure.conflict ? 'warning' : 'danger'}
          title={failure.title}
          testID="custody-error"
        >
          {failure.body}
        </Banner>
      ) : null}

      {!allowedNow && !ctx.stale ? (
        <>
          <Banner
            tone="info"
            title={i18n.t('custody.form.notAllowed.title')}
            testID="custody-not-allowed"
          >
            {i18n.t('custody.form.notAllowed.body', { action: TITLES[kind] })}
          </Banner>
          <Button
            label={i18n.t('custody.form.notAllowed.back')}
            variant="secondary"
            onPress={onClose}
            testID="custody-back"
          />
        </>
      ) : (
        <>
          {kind === 'checkout' ? (
            <>
              {openRepair ? (
                // AT-014 (ED-67 amendment): an open repair warns, it never blocks the check-out
                <Banner
                  tone="warning"
                  title={i18n.t('custody.form.openRepair.title')}
                  testID="custody-open-repair"
                >
                  {i18n.t('custody.form.openRepair.body', {
                    date: openRepair.reported_at
                      ? formatDay(instantDay(openRepair.reported_at))
                      : '-',
                    title: openRepair.title,
                  })}
                </Banner>
              ) : null}
              {targetPicker(i18n.t('custody.form.checkoutTo'))}
              {returnDate}
              {deployed.length > 1 ? (
                <Segmented
                  label={i18n.t('custody.form.statusAfterCheckout')}
                  options={[
                    { value: '', label: i18n.t('custody.form.statusDefault') },
                    ...deployed.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  value={statusId}
                  onChange={setStatusId}
                  testID="custody-status"
                />
              ) : null}
              {noteField}
              {photoField}
            </>
          ) : kind === 'checkin' ? (
            <>
              <ConditionTiles
                value={condition}
                onChange={setCondition}
                testID="custody-condition"
              />
              {mayNeedRepair(condition) ? (
                <RepairHint testID="custody-repair-hint">
                  {onLogRepair
                    ? i18n.t('custody.form.repairHint.withRepairs')
                    : i18n.t('custody.form.repairHint.withoutRepairs')}
                </RepairHint>
              ) : null}
              {returnable.length > 0 ? (
                <Segmented
                  label={i18n.t('custody.form.statusAfterCheckin')}
                  options={[
                    { value: '', label: i18n.t('custody.form.statusDefaultReady') },
                    ...returnable.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  value={statusId}
                  onChange={setStatusId}
                  testID="custody-status"
                />
              ) : null}
              <SearchPicker
                label={i18n.t('custody.form.locationNow')}
                value={location}
                onChange={(v) => {
                  locationTouched.current = true;
                  setLocation(v);
                }}
                search={(q) =>
                  api ? searchLocations(api, q) : Promise.reject(new Error('offline'))
                }
                placeholder={i18n.t('custody.form.searchLocations')}
                icon="map-pin"
                error={errors.checkin_location_id ?? null}
                testID="custody-location"
              />
              {noteField}
              {photoField}
            </>
          ) : (
            <>
              {targetPicker(i18n.t('custody.form.transferTo'))}
              <SearchPicker
                label={i18n.t('custody.form.physicalDestination.label')}
                value={toLocation}
                onChange={setToLocation}
                search={(q) =>
                  api ? searchLocations(api, q) : Promise.reject(new Error('offline'))
                }
                placeholder={i18n.t('custody.form.physicalDestination.placeholder')}
                clearable
                icon="map-pin"
                error={errors.to_location_id ?? null}
                testID="custody-to-location"
              />
              {returnDate}
              <TextField
                label={i18n.t('custody.form.reason')}
                value={reason}
                onChangeText={setReason}
                maxLength={REASON_MAX}
                error={errors.reason ?? null}
                testID="custody-reason"
              />
              {noteField}
              {photoField}
            </>
          )}

          <View style={{ flexGrow: 1 }} />
          {uploading || busyPhoto ? (
            <Text muted testID="custody-waiting-photo">
              {i18n.t('custody.form.waitingForPhoto')}
            </Text>
          ) : null}
          <Button
            label={sending ? i18n.t(`custody.sending.${kind}`) : TITLES[kind]}
            onPress={() => void submit()}
            loading={sending}
            disabled={uploading || busyPhoto}
            testID="custody-submit"
          />
        </>
      )}
    </SheetScreen>
  );
}

const TARGET_ICONS: Record<TargetType, IconName> = {
  person: 'user',
  location: 'map-pin',
  asset: 'package',
};

// ------------------------------------------------------------------------------- the sheet

/**
 * The sheet surface of the custody and repair modals (CheckOut.dc.html, 0.3.6): the sunken surface
 * with 28 pt top corners over the app background and, on iOS, where the modal is swiped down to
 * close, the grab handle.
 */
export function SheetScreen({ children, testID }: { children: ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={{ flex: 1, backgroundColor: t.colors.bg }}
      testID={testID}
    >
      <View
        style={{
          flex: 1,
          marginTop: t.space[2],
          backgroundColor: t.colors.sunken,
          borderTopStartRadius: t.radius.sheet,
          borderTopEndRadius: t.radius.sheet,
          borderWidth: 1,
          borderBottomWidth: 0,
          borderColor: t.colors.borderStrong,
          overflow: 'hidden',
        }}
      >
        {Platform.OS === 'ios' ? (
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={{
              alignSelf: 'center',
              width: 44,
              height: 5,
              borderRadius: 3,
              marginTop: 10,
              backgroundColor: t.colors.borderStrong,
            }}
          />
        ) : null}
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View
            style={{
              paddingHorizontal: t.space[5],
              paddingTop: t.space[2],
              paddingBottom: t.space[8],
              gap: t.space[4],
              flexGrow: 1,
            }}
          >
            {children}
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

/** The sheet's header: Cancel on the left, the title with the asset tag (mono) in the middle. */
export function SheetHeader({
  title,
  tag,
  onCancel,
  cancelTestID,
  titleTestID,
}: {
  title: string;
  tag: string;
  onCancel: () => void;
  cancelTestID: string;
  titleTestID: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={i18n.t('common.cancel')}
        onPress={onCancel}
        testID={cancelTestID}
        style={({ pressed }) => ({
          minHeight: t.size.touch,
          minWidth: 64,
          justifyContent: 'center',
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <RNText style={[t.text.body, t.font.semibold, { color: t.colors.primary.text }]}>
          {i18n.t('common.cancel')}
        </RNText>
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text
          variant="title"
          testID={titleTestID}
          style={{ ...t.font.bold, fontSize: 17, textAlign: 'center' }}
        >
          {`${title} `}
          <RNText style={t.font.monoSemibold}>{tag}</RNText>
        </Text>
      </View>
      {/* Balances the Cancel link so the title stays centred. */}
      <View style={{ minWidth: 64 }} />
    </View>
  );
}

/** The asset at the top of a sheet: its icon (or the holder's initials), name, a line, the status. */
export function AssetSummary({
  card,
  line,
  icon = 'package',
  badge = true,
}: {
  card: AssetCard;
  line?: ReactNode;
  icon?: IconName;
  /** The status pill at the end (off where the line already says the status). */
  badge?: boolean;
}) {
  const t = useTheme();
  const tone = card.status ? stateTone(card.status.stateType) : 'neutral';
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        padding: t.space[3],
        borderRadius: t.radius.tile,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.colors.border,
      }}
    >
      {card.holder?.type === 'person' ? (
        <Avatar name={card.holder.name} size={40} plain />
      ) : (
        <IconTile name={icon} color={badgeColors(t, tone).text} size={40} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ ...t.font.semibold }}>{card.title}</Text>
        {line}
      </View>
      {badge && card.status ? <Badge label={card.status.name} tone={tone} /> : null}
    </View>
  );
}

// ------------------------------------------------------------------------------- condition

/**
 * The check-in's condition (CheckIn.dc.html): tiles with a coloured dot, a radio group; "Not
 * recorded" stays a choice. The chosen tile is outlined and its dot becomes a check mark, so the
 * choice is never said by colour alone.
 */
function ConditionTiles({
  value,
  onChange,
  testID,
}: {
  value: Condition | '';
  onChange: (value: Condition | '') => void;
  testID: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const dots: Record<Condition, string> = {
    good: t.colors.success.solid,
    fair: t.colors.info.solid,
    poor: t.colors.warning.solid,
    damaged: t.colors.danger.solid,
  };
  const options: Array<{ value: Condition | ''; label: string }> = [
    { value: '', label: i18n.t('custody.condition.notRecorded') },
    ...CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABELS[c] })),
  ];
  return (
    <View style={{ gap: t.space[2] }}>
      <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>
        {i18n.t('custody.condition.label')}
      </RNText>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={i18n.t('custody.condition.label')}
        testID={testID}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}
      >
        {options.map((o) => {
          const selected = o.value === value;
          const dot = o.value ? dots[o.value] : t.colors.muted;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityLabel={o.label}
              accessibilityState={{ checked: selected, selected }}
              onPress={() => onChange(o.value)}
              testID={`${testID}-${o.value}`}
              style={({ pressed }) => ({
                flexGrow: 1,
                flexBasis: 56,
                minHeight: 64,
                paddingHorizontal: t.space[1],
                paddingVertical: t.space[2],
                gap: t.space[1],
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: t.radius.tile,
                borderWidth: 1.5,
                borderColor: selected ? t.colors.text : t.colors.border,
                backgroundColor: selected ? t.colors.raised : t.colors.surface,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              {selected ? (
                <Icon name="check" size={14} color={o.value ? dot : t.colors.text} />
              ) : (
                <View
                  style={{
                    width: 10,
                    aspectRatio: 1,
                    borderRadius: 5,
                    marginVertical: 2,
                    backgroundColor: o.value ? dot : 'transparent',
                    borderWidth: o.value ? 0 : 1.5,
                    borderColor: dot,
                  }}
                />
              )}
              <RNText
                style={[
                  t.text.caption,
                  selected ? t.font.semibold : t.font.medium,
                  { color: selected ? t.colors.text : t.colors.muted, textAlign: 'center' },
                ]}
              >
                {o.label}
              </RNText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** "Needs a repair?" (CheckIn.dc.html's amber section): what to do about a poor or damaged return. */
function RepairHint({ children, testID }: { children: string; testID: string }) {
  const t = useTheme();
  const i18n = useI18n();
  return (
    <View
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      testID={testID}
      style={{
        borderRadius: t.radius.card,
        borderWidth: 1,
        borderColor: alpha(t.colors.warning.text, 0.35),
        backgroundColor: t.colors.surface,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: t.space[3],
          paddingHorizontal: 14,
          backgroundColor: t.colors.warning.subtle,
        }}
      >
        <Icon name="tool" size={20} color={t.colors.warning.text} />
        <RNText style={[t.text.body, t.font.semibold, { color: t.colors.warning.text, flex: 1 }]}>
          {i18n.t('custody.form.repairHint.title')}
        </RNText>
      </View>
      <RNText style={[t.text.body, t.font.regular, { color: t.colors.text, padding: 14 }]}>
        {children}
      </RNText>
    </View>
  );
}

// ------------------------------------------------------------------------------- done

/** The big mint check of the done state (Done.dc.html). */
export function DoneMark() {
  const t = useTheme();
  const i18n = useI18n();
  const size = 140;
  const c = size / 2;
  return (
    <View
      accessible
      accessibilityLabel={i18n.t('custody.done.success')}
      style={{ width: size, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={StyleSheet.absoluteFill}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={size} height={size}>
          <Circle
            cx={c}
            cy={c}
            r={c - 6}
            fill="none"
            stroke={t.colors.primary.solid}
            strokeWidth={9}
          />
          <Circle cx={c} cy={c} r={c - 22} fill={t.colors.primary.solid} />
        </Svg>
      </View>
      <Icon name="check" size={56} color={t.colors.primary.on} />
    </View>
  );
}

/** A soft mint glow behind the done state's check (decorative). */
export function DoneGlow() {
  const t = useTheme();
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', start: -24, end: -24, top: -48, height: 320 }}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="done-glow" cx="50%" cy="45%" rx="60%" ry="50%">
            <Stop offset="0" stopColor={t.colors.primary.solid} stopOpacity={0.22} />
            <Stop offset="1" stopColor={t.colors.primary.solid} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#done-glow)" />
      </Svg>
    </View>
  );
}

function DoneView({
  api,
  kind,
  card,
  step,
  photos,
  clock,
  onScanNext,
  onClose,
  onLogRepair,
  onConfirmNow,
}: {
  api: TypedClient | null;
  kind: CustodyKind;
  card: AssetCard;
  step: Extract<Step, { kind: 'done' }>;
  photos: SheetPhoto[];
  clock: () => number;
  onScanNext: () => void;
  onClose: () => void;
  onLogRepair?: () => void;
  onConfirmNow?: (assignmentId: string) => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const { done } = step;
  const [left, setLeft] = useState(UNDO_SECONDS);
  const [undo, setUndo] = useState<'idle' | 'busy' | 'done' | { failed: string }>('idle');
  const undoKey = useRef(Crypto.randomUUID());

  useEffect(() => {
    if (undo !== 'idle') return;
    const timer = setInterval(() => {
      const remaining = UNDO_SECONDS - Math.floor((clock() - step.at) / 1000);
      setLeft(Math.max(0, remaining));
    }, 500);
    return () => clearInterval(timer);
  }, [clock, step.at, undo]);

  const holder = done.asset.current_assignment?.target_name ?? null;
  const due = done.asset.current_assignment?.expected_return ?? null;
  const statusAfter = done.asset.status ?? null;
  const canUndo = !!api && !!done.etag && left > 0 && undo === 'idle' && !done.replayed;

  // ED-109: the person asked to confirm, and whether they can answer on this phone at once
  const asked =
    undo !== 'done' && done.assignment.acceptance_state === 'pending' ? step.receiver : null;
  const confirmNow =
    asked && onConfirmNow ? { name: asked, open: () => onConfirmNow(done.assignment.id) } : null;

  const runUndo = async () => {
    if (!api || !done.etag) return;
    setUndo('busy');
    try {
      await undoCustody(api, card.id, done.assignment.id, done.etag, undoKey.current);
      setUndo('done');
    } catch (err) {
      setUndo({ failed: undoFailureText(err, card.tag) });
    }
  };

  return (
    <Screen testID="custody-done">
      <View style={{ alignItems: 'center', gap: t.space[5], marginTop: t.space[8] }}>
        <DoneGlow />
        <DoneMark />
        <View style={{ alignItems: 'center', gap: t.space[2] }}>
          <Text variant="display" testID="custody-done-title" style={{ textAlign: 'center' }}>
            {undo === 'done' ? i18n.t('custody.done.undone') : doneTitle(kind)}
          </Text>
          <Text testID="custody-done-line" style={{ textAlign: 'center' }}>
            {undo === 'done' ? (
              i18n.t('custody.done.backAsWas', { tag: card.tag })
            ) : kind === 'checkin' ? (
              i18n.t('custody.done.back', { tag: card.tag })
            ) : (
              <>
                <RNText style={t.font.monoSemibold}>{card.tag}</RNText>
                <RNText style={{ color: t.colors.primary.text }}>{' → '}</RNText>
                {holder ?? ''}
              </>
            )}
          </Text>
          {undo !== 'done' && due && kind !== 'checkin' ? (
            <Text muted testID="custody-done-due">
              {i18n.t('custody.done.due', { date: formatDay(due) })}
            </Text>
          ) : null}
        </View>
      </View>

      {undo !== 'done' && statusAfter ? (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
          <IconTile
            name="package"
            color={badgeColors(t, stateTone(statusAfter.state_type)).text}
            size={40}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ ...t.font.semibold }}>{card.title}</Text>
            <Text variant="caption" muted>
              {i18n.t(`custody.done.statusAfter.${kind}`, { status: statusAfter.name })}
            </Text>
          </View>
        </Card>
      ) : null}

      {step.notes.map((n) => (
        <Banner key={n} tone="warning">
          {n}
        </Banner>
      ))}
      {photos.some((p) => p.status === 'scanning') ? (
        <Text muted>{i18n.t('custody.done.scanning')}</Text>
      ) : null}
      {typeof undo === 'object' ? (
        <Banner tone="danger" testID="custody-undo-failed">
          {undo.failed}
        </Banner>
      ) : null}

      {canUndo || undo === 'busy' ? (
        <UndoPill
          left={left}
          busy={undo === 'busy'}
          onPress={() => void runUndo()}
          testID="custody-undo"
        />
      ) : null}

      <View style={{ flexGrow: 1 }} />
      {asked ? (
        <Text muted testID="custody-emailed" style={{ textAlign: 'center' }}>
          {i18n.t(
            done.assignment.acceptance_link_sent_at
              ? 'custody.receipt.emailed'
              : 'custody.receipt.noEmail',
            { name: asked },
          )}
        </Text>
      ) : null}
      {confirmNow ? (
        <Button
          label={i18n.t('custody.receipt.confirmNow', { name: confirmNow.name })}
          onPress={confirmNow.open}
          testID="custody-confirm-now"
        />
      ) : null}
      {onLogRepair && undo !== 'done' ? (
        <Button
          label={i18n.t('custody.done.logRepair')}
          icon="tool"
          onPress={onLogRepair}
          accessibilityHint={i18n.t('custody.done.logRepairHint')}
          testID="custody-log-repair"
        />
      ) : null}
      <Button
        label={i18n.t('custody.done.scanNext')}
        icon="maximize"
        variant={onLogRepair || confirmNow ? 'secondary' : 'primary'}
        onPress={onScanNext}
        testID="custody-scan-next"
      />
      <Button
        label={i18n.t('common.done')}
        variant="secondary"
        onPress={onClose}
        testID="custody-close"
      />
    </Screen>
  );
}

/** Undo with its countdown (Done.dc.html): a pill with a ring that empties as the seconds run out. */
function UndoPill({
  left,
  busy,
  onPress,
  testID,
}: {
  left: number;
  busy: boolean;
  onPress: () => void;
  testID: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const label = i18n.t('custody.undo.button', { seconds: left });
  const size = 30;
  const r = 12;
  const circumference = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, left / UNDO_SECONDS));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={i18n.t('custody.undo.hint', { seconds: UNDO_SECONDS })}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: t.size.touch,
        paddingStart: t.space[2],
        paddingEnd: 18,
        borderRadius: t.radius.full,
        borderWidth: 1.5,
        borderColor: t.colors.borderStrong,
        backgroundColor: t.colors.surface,
        opacity: busy ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      {busy ? (
        <View style={{ width: size, aspectRatio: 1, justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.text} />
        </View>
      ) : (
        <View accessible={false} importantForAccessibility="no-hide-descendants">
          <Svg width={size} height={size}>
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={t.colors.border}
              strokeWidth={3}
            />
            {share > 0 ? (
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={t.colors.brand.glow}
                strokeWidth={3}
                strokeLinecap="round"
                strokeDasharray={`${circumference} ${circumference}`}
                strokeDashoffset={circumference * (1 - share)}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            ) : null}
          </Svg>
        </View>
      )}
      <RNText style={[t.text.body, t.font.semibold, { color: t.colors.text }]}>{label}</RNText>
    </Pressable>
  );
}

// ------------------------------------------------------------------------------- queued

function QueuedView({
  outbox,
  step,
  onScanNext,
  onClose,
}: {
  outbox: OutboxValue;
  step: Extract<Step, { kind: 'queued' }>;
  onScanNext: () => void;
  onClose: () => void;
}) {
  const i18n = useI18n();
  const entry = outbox.snapshot.entries.find((e) => e.id === step.entryId);
  const sent = !entry;
  return (
    <Screen testID="custody-queued">
      {sent ? (
        <Banner
          tone="success"
          title={i18n.t('custody.queued.sentTitle')}
          testID="custody-queued-sent"
        >
          {i18n.t('custody.queued.sent', { summary: step.summary })}
        </Banner>
      ) : entry?.state === 'failed' ? (
        <Banner
          tone="danger"
          title={entry.error?.title ?? i18n.t('custody.queued.failedTitle')}
          testID="custody-queued-failed"
        >
          {entry.error?.body ?? ''}
        </Banner>
      ) : (
        <Banner
          tone="warning"
          title={i18n.t('common.offline.title')}
          icon="wifi-off"
          testID="custody-queued-banner"
        >
          {i18n.t('custody.queued.saved', { summary: step.summary })}
        </Banner>
      )}
      {step.asked && !sent && entry?.state !== 'failed' ? (
        <Text muted testID="custody-queued-confirm">
          {i18n.t('custody.receipt.afterSend')}
        </Text>
      ) : null}
      {!sent && entry?.state !== 'failed' ? (
        <Button
          label={i18n.t('common.retryNow')}
          variant="secondary"
          icon="refresh-cw"
          onPress={() => void outbox.drain()}
          loading={outbox.snapshot.draining}
          testID="custody-retry"
        />
      ) : null}
      <View style={{ flexGrow: 1 }} />
      <Button
        label={i18n.t('custody.done.scanNext')}
        icon="maximize"
        onPress={onScanNext}
        testID="custody-scan-next"
      />
      <Button
        label={i18n.t('common.done')}
        variant="secondary"
        onPress={onClose}
        testID="custody-close"
      />
    </Screen>
  );
}
