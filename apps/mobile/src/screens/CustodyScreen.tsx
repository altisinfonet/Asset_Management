import type { TypedClient } from '@assettracker/api-client';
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
  custodyDefaultDays,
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
import type { Repair } from '@/lib/repairs';
import { openRepairOf } from '@/lib/repairs-api';
import { resolveCode } from '@/lib/scan';
import { instantDay } from '@/lib/time-zone';
import { Chip, Segmented } from '@/ui/controls';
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
  | { kind: 'done'; done: CustodyDone; summary: string; notes: string[]; at: number }
  | { kind: 'queued'; entryId: string; summary: string };

interface Context {
  card: AssetCard;
  etag: string | null;
  statuses: StatusLabel[];
  defaultDays: number | null;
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

const SENDING: Record<CustodyKind, string> = {
  checkout: 'Checking out…',
  checkin: 'Checking in…',
  transfer: 'Transferring…',
};

const TARGET_TYPES: Array<{ value: TargetType; label: string }> = [
  { value: 'person', label: 'Person' },
  { value: 'location', label: 'Location' },
  { value: 'asset', label: 'Asset' },
];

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
  canReadRepairs = false,
  feedback = haptics,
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
  /** `repair:read`: a check-out warns when the asset has an open repair (AT-014). */
  canReadRepairs?: boolean;
  feedback?: Feedback;
  pickPicture?: () => Promise<Picture | null>;
  prepare?: typeof preparePhoto;
  takePicture?: () => Promise<Picture | null>;
  clock?: () => number;
}) {
  const t = useTheme();
  const [ctx, setCtx] = useState<Context | null>(
    start
      ? {
          card: start,
          etag: start.etag ?? null,
          statuses: [],
          defaultDays: null,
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
    const [statuses, defaultDays, repair] = await Promise.all([
      listStatuses(api),
      kind === 'checkin' ? Promise.resolve(null) : custodyDefaultDays(api),
      kind === 'checkout' && canReadRepairs ? openRepairOf(api, base.id) : Promise.resolve(null),
    ]);
    if (live.current) setOpenRepair(repair);
    const next: Context = {
      card: { ...base, etag },
      etag,
      statuses,
      defaultDays,
      locationLabel: locationText,
      stale: false,
    };
    if (live.current) {
      setCtx(next);
      setLoadFailed(false);
    }
    return next;
  }, [api, code, kind, canReadRepairs]);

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
      setLocation({ id: ctx.card.locationId, label: ctx.locationLabel ?? 'Current location' });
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
      updatePhoto(id, { status: 'failed', error: 'the picture could not be read' });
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

  const submit = async () => {
    if (!ctx) return;
    setFailure(null);
    let local: FieldErrors;
    let body: CustodyBody;
    let targetLabel: string | null = null;
    if (kind === 'checkout') {
      const form = { target: targetValue(), expectedReturn: expected.trim(), statusId, note };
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
      });
      return;
    }
    if (outcome.status === 'queued') {
      feedback.warn();
      setStep({ kind: 'queued', entryId: outcome.entry.id, summary });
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
          <Banner tone="warning" title="No connection to the server">
            Open the asset from its card once the connection is back.
          </Banner>
        ) : loadFailed ? (
          <Banner tone="warning" title="Could not open this asset">
            It may have been removed or be outside your locations. Go back and scan it again.
          </Banner>
        ) : (
          <View style={{ alignItems: 'center', gap: t.space[2] }}>
            <ActivityIndicator
              accessibilityLabel="Loading the asset"
              color={t.colors.primary.solid}
            />
            <Text muted>Loading…</Text>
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
        options={TARGET_TYPES}
        value={targetType}
        onChange={(v) => {
          setTargetType(v);
          setTarget(null);
        }}
        testID="custody-target-type"
      />
      <SearchPicker
        key={targetType}
        label={
          targetType === 'person' ? 'Person' : targetType === 'location' ? 'Location' : 'Asset'
        }
        value={target}
        onChange={setTarget}
        search={search}
        recent={targetType === 'person' ? recent : []}
        placeholder={
          targetType === 'person'
            ? 'Search people by name or email'
            : targetType === 'location'
              ? 'Search locations'
              : 'Search by tag or name'
        }
        icon={TARGET_ICONS[targetType]}
        error={errors.target ?? errors.person_id ?? errors.location_id ?? errors.target_asset_id}
        testID="custody-target"
      />
    </View>
  );

  const returnDate = (
    <View style={{ gap: t.space[2] }}>
      <TextField
        label="Expected return (optional)"
        hint="YYYY-MM-DD; leave empty when there is no due date."
        value={expected}
        onChangeText={setExpected}
        placeholder="YYYY-MM-DD"
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        error={errors.expected_return ?? null}
        testID="custody-return"
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
        {returnPresets().map((p) => (
          <Chip
            key={p.label}
            label={p.label}
            selected={expected === p.value}
            onPress={() => setExpected(p.value)}
            testID={`custody-return-${p.label.replace(/\s+/g, '-').toLowerCase()}`}
          />
        ))}
      </View>
      {expected ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          <Icon name="calendar" size={16} color={t.colors.muted} />
          <Text variant="caption" style={{ ...t.font.semibold }}>
            {`Due ${formatDay(expected)}`}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const noteField = (
    <TextField
      label="Notes (optional)"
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
              {`From ${card.holder.name}`}
            </Text>
          ) : ctx.locationLabel ? (
            <Text variant="caption" muted>
              {ctx.locationLabel}
            </Text>
          ) : null
        }
      />

      {ctx.stale && (!api || loadFailed === 'offline') ? (
        <Banner tone="warning" title="Offline">
          The asset could not be read again. The action is saved and sent when the connection is
          back.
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
          <Banner tone="info" title="Not possible now" testID="custody-not-allowed">
            {`${TITLES[kind]} is not possible for this asset in its current state or for your role.`}
          </Banner>
          <Button
            label="Back to the card"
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
                <Banner tone="warning" title="Open repair" testID="custody-open-repair">
                  {`This asset has an open repair (logged ${
                    openRepair.reported_at ? formatDay(instantDay(openRepair.reported_at)) : '-'
                  }: ${openRepair.title}). Check it out anyway?`}
                </Banner>
              ) : null}
              {targetPicker('Check out to')}
              {returnDate}
              {deployed.length > 1 ? (
                <Segmented
                  label="Status after check-out"
                  options={[
                    { value: '', label: 'Default' },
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
                    ? 'Check it in here, then press Log a repair on the next screen: the repair can move it to a status such as In repair.'
                    : 'Check it in here (choose a status such as In repair if your organisation has one). Someone who manages repairs can log the repair.'}
                </RepairHint>
              ) : null}
              {returnable.length > 0 ? (
                <Segmented
                  label="Status after check-in"
                  options={[
                    { value: '', label: 'Default (ready)' },
                    ...returnable.map((s) => ({ value: s.id, label: s.name })),
                  ]}
                  value={statusId}
                  onChange={setStatusId}
                  testID="custody-status"
                />
              ) : null}
              <SearchPicker
                label="Location now"
                value={location}
                onChange={(v) => {
                  locationTouched.current = true;
                  setLocation(v);
                }}
                search={(q) =>
                  api ? searchLocations(api, q) : Promise.reject(new Error('offline'))
                }
                placeholder="Search locations"
                icon="map-pin"
                error={errors.checkin_location_id ?? null}
                testID="custody-location"
              />
              {noteField}
              {photoField}
            </>
          ) : (
            <>
              {targetPicker('Transfer to')}
              <SearchPicker
                label="Physical destination (optional)"
                value={toLocation}
                onChange={setToLocation}
                search={(q) =>
                  api ? searchLocations(api, q) : Promise.reject(new Error('offline'))
                }
                placeholder="Only if it differs from where the new holder is"
                clearable
                icon="map-pin"
                error={errors.to_location_id ?? null}
                testID="custody-to-location"
              />
              {returnDate}
              <TextField
                label="Reason (optional)"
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
              Waiting for the photo to finish
            </Text>
          ) : null}
          <Button
            label={sending ? SENDING[kind] : TITLES[kind]}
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
          borderTopLeftRadius: t.radius.sheet,
          borderTopRightRadius: t.radius.sheet,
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
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel"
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
          Cancel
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
  const dots: Record<Condition, string> = {
    good: t.colors.success.solid,
    fair: t.colors.info.solid,
    poor: t.colors.warning.solid,
    damaged: t.colors.danger.solid,
  };
  const options: Array<{ value: Condition | ''; label: string }> = [
    { value: '', label: 'Not recorded' },
    ...CONDITIONS.map((c) => ({ value: c, label: CONDITION_LABELS[c] })),
  ];
  return (
    <View style={{ gap: t.space[2] }}>
      <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>Condition</RNText>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Condition"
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
          Needs a repair?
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
  const size = 140;
  const c = size / 2;
  return (
    <View
      accessible
      accessibilityLabel="Success"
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
      style={{ position: 'absolute', left: -24, right: -24, top: -48, height: 320 }}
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

const AFTER: Record<CustodyKind, string> = {
  checkout: 'check-out',
  checkin: 'check-in',
  transfer: 'transfer',
};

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
}) {
  const t = useTheme();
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
            {undo === 'done' ? 'Undone' : doneTitle(kind)}
          </Text>
          <Text testID="custody-done-line" style={{ textAlign: 'center' }}>
            {undo === 'done' ? (
              `${card.tag} is back as it was.`
            ) : kind === 'checkin' ? (
              `${card.tag} is back.`
            ) : (
              <>
                <RNText style={t.font.monoSemibold}>{card.tag}</RNText>
                <RNText style={{ color: t.colors.primary.text }}>{' → '}</RNText>
                {holder ?? ''}
              </>
            )}
          </Text>
          {undo !== 'done' && due && kind !== 'checkin' ? (
            <Text muted testID="custody-done-due">{`Due ${formatDay(due)}`}</Text>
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
              {`Status after ${AFTER[kind]}: ${statusAfter.name}`}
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
        <Text muted>
          The photo is being checked for viruses; it shows in the history once it is clean.
        </Text>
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
      {onLogRepair && undo !== 'done' ? (
        <Button
          label="Log a repair"
          icon="tool"
          onPress={onLogRepair}
          accessibilityHint="Opens the repair sheet for this asset"
          testID="custody-log-repair"
        />
      ) : null}
      <Button
        label="Scan next"
        icon="maximize"
        variant={onLogRepair ? 'secondary' : 'primary'}
        onPress={onScanNext}
        testID="custody-scan-next"
      />
      <Button label="Done" variant="secondary" onPress={onClose} testID="custody-close" />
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
  const label = `Undo (${left}s)`;
  const size = 30;
  const r = 12;
  const circumference = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, left / UNDO_SECONDS));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={`You can undo this for ${UNDO_SECONDS} seconds`}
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
        paddingLeft: t.space[2],
        paddingRight: 18,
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
  const entry = outbox.snapshot.entries.find((e) => e.id === step.entryId);
  const sent = !entry;
  return (
    <Screen testID="custody-queued">
      {sent ? (
        <Banner tone="success" title="Sent" testID="custody-queued-sent">
          {`${step.summary}: done.`}
        </Banner>
      ) : entry?.state === 'failed' ? (
        <Banner tone="danger" title={entry.error?.title ?? 'Failed'} testID="custody-queued-failed">
          {entry.error?.body ?? ''}
        </Banner>
      ) : (
        <Banner
          tone="warning"
          title="Could not reach the server"
          icon="wifi-off"
          testID="custody-queued-banner"
        >
          {`Saved, will retry: ${step.summary}. It is sent when the connection is back; nothing is applied twice.`}
        </Banner>
      )}
      {!sent && entry?.state !== 'failed' ? (
        <Button
          label="Retry now"
          variant="secondary"
          icon="refresh-cw"
          onPress={() => void outbox.drain()}
          loading={outbox.snapshot.draining}
          testID="custody-retry"
        />
      ) : null}
      <View style={{ flexGrow: 1 }} />
      <Button label="Scan next" icon="maximize" onPress={onScanNext} testID="custody-scan-next" />
      <Button label="Done" variant="secondary" onPress={onClose} testID="custody-close" />
    </Screen>
  );
}
