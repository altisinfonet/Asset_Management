import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text as RNText, View } from 'react-native';
import {
  type AssetCard,
  cardFromResolve,
  type CustodyPhotos,
  custodyPhotos,
  enrichCard,
  formatDay,
  type Handoff,
  stateTone,
} from '@/lib/asset-card';
import { type CustodyKind, custodyActions, TITLES } from '@/lib/custody';
import type { OutboxSnapshot } from '@/lib/outbox';
import { formatMoney, isOpen, type Repair, STATUS_LABELS } from '@/lib/repairs';
import { listAssetRepairs } from '@/lib/repairs-api';
import { problemText, resolveCode, type ScanOutcome } from '@/lib/scan';
import { clock, scanTimings, type ScanTimings } from '@/lib/scan-timings';
import { Badge, Banner, Button, Card, ListItem, Screen, Text } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { useTheme } from '@/ui/theme';

type Problem = Exclude<ScanOutcome, { kind: 'asset' }>;

/**
 * MOB-03, the asset quick view (M3-SCAN-02): picture, tag, name, status, who has it and until when,
 * then location, model, category and serial, and the actions this user may take on it now (the
 * server's `allowed_actions`): **Check in**, **Check out** and **Transfer** open their sheet (0.3.3,
 * M3-FLOW-01); **Log a repair** opens the repair sheet (0.3.4, M3-FLOW-05). Below: the asset's open
 * and recent **Repairs** (each open one with **Close repair** for roles that manage repairs) and the
 * photos of its last check-out and last check-in. An action of this asset still waiting in the retry
 * queue is shown, and new actions wait until it is sent or discarded. Pull down to read it again (it
 * is also read again when a sheet closes); Back returns to the scanner.
 */
export function AssetCardScreen({
  api,
  code,
  handoff,
  onBack,
  onAction,
  outbox,
  onViewQueue,
  reloadSignal = 0,
  autoAction,
  canReadRepairs = false,
  canManageRepairs = false,
  onLogRepair,
  onCloseRepair,
  now = clock,
  timings = scanTimings,
}: {
  api: TypedClient | null;
  /** The label code (or tag) the card is for. */
  code: string;
  /** The scanner's result, when the card was opened by a scan. */
  handoff?: Handoff;
  onBack: () => void;
  /** Opens the sheet of a custody action for this card. */
  onAction?: (kind: CustodyKind, card: AssetCard) => void;
  /** The retry queue (its banner and this asset's waiting actions). */
  outbox?: { snapshot: OutboxSnapshot; drain: () => Promise<void> };
  onViewQueue?: () => void;
  /** Changes when the card should be read again (a sheet closed). */
  reloadSignal?: number;
  /** Opened from Home's Check out / Check in / Transfer (or Repairs): open that sheet once, if allowed. */
  autoAction?: CustodyKind | 'repair';
  /** `repair:read`: the card lists the asset's repairs. */
  canReadRepairs?: boolean;
  /** `repair:manage`: open repairs offer **Close repair**. */
  canManageRepairs?: boolean;
  onLogRepair?: (card: AssetCard) => void;
  onCloseRepair?: (card: AssetCard, repair: Repair) => void;
  now?: () => number;
  timings?: ScanTimings;
}) {
  const t = useTheme();
  const [card, setCard] = useState<AssetCard | null>(() =>
    handoff ? cardFromResolve(handoff.result) : null,
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [photos, setPhotos] = useState<CustodyPhotos | null>(null);
  const [repairs, setRepairs] = useState<Repair[] | null>(null);
  const timed = useRef(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // Scan-to-result: the card is on screen (this effect runs after the first frame was committed).
  useEffect(() => {
    if (!handoff || timed.current) return;
    timed.current = true;
    timings.record({ ms: now() - handoff.startedAt, outcome: 'card', source: handoff.source });
  }, [handoff, now, timings]);

  /** From the scanner's result when there is one (`start`), else from a fresh lookup of the code. */
  const load = useCallback(
    async (start: AssetCard | null) => {
      if (!api) return;
      let base = start;
      if (!base) {
        const outcome = await resolveCode(api, code);
        if (!live.current) return;
        if (outcome.kind !== 'asset') {
          setProblem(outcome);
          if (outcome.kind === 'not-found') setCard(null);
          return;
        }
        setProblem(null);
        base = cardFromResolve(outcome.result);
        setCard(base);
      }
      const id = base.id;
      const [full, photos, list] = await Promise.all([
        enrichCard(api, base),
        custodyPhotos(api, id),
        canReadRepairs ? listAssetRepairs(api, id).catch(() => null) : Promise.resolve(null),
      ]);
      if (!live.current) return;
      setCard(full);
      setPhotos(photos);
      setRepairs(list);
    },
    [api, code, canReadRepairs],
  );

  const initial = useRef(card);
  useEffect(() => {
    void load(initial.current);
  }, [load]);

  // A sheet closed (or the queue sent something): read the card again.
  const firstSignal = useRef(reloadSignal);
  useEffect(() => {
    if (reloadSignal === firstSignal.current) return;
    void load(null);
  }, [reloadSignal, load]);

  const pending =
    card && outbox ? outbox.snapshot.entries.filter((e) => e.assetId === card.id) : [];
  const custody = card ? custodyActions(card.allowed) : [];
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !autoAction || !card) return;
    if (autoAction === 'repair') {
      if (!onLogRepair) return;
      auto.current = true;
      if (card.allowed.includes('open_repair') && pending.length === 0) onLogRepair(card);
      return;
    }
    if (!onAction) return;
    auto.current = true;
    if (custody.includes(autoAction) && pending.length === 0) onAction(autoAction, card);
  }, [autoAction, card, custody, pending.length, onAction, onLogRepair]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load(null);
    } finally {
      if (live.current) setRefreshing(false);
    }
  };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to the scanner"
        onPress={onBack}
        testID="card-back"
        style={{ minHeight: t.size.touch, minWidth: t.size.touch, justifyContent: 'center' }}
      >
        <RNText
          style={[t.text.body, { color: t.colors.primary.text, fontWeight: t.weight.semibold }]}
        >
          ‹ Scan
        </RNText>
      </Pressable>
      <Text variant="title" mono testID="card-tag">
        {card?.tag ?? code}
      </Text>
    </View>
  );

  if (!card) {
    return (
      <Screen testID="asset-card" refreshing={refreshing} onRefresh={() => void refresh()}>
        {header}
        {problem ? (
          <>
            <Banner tone="warning" title={problemText(problem).title} testID="card-problem">
              {problemText(problem).body}
            </Banner>
            <Button label="Scan another label" onPress={onBack} testID="card-scan-next" />
          </>
        ) : (
          <View style={{ gap: t.space[2], alignItems: 'center' }}>
            <ActivityIndicator
              accessibilityLabel="Loading the asset"
              color={t.colors.primary.solid}
            />
            <Text muted>Looking up…</Text>
          </View>
        )}
      </Screen>
    );
  }

  const mayRepair = card.allowed.includes('open_repair') && !!onLogRepair;
  // Checked out and the role manages repairs: the server refuses a repair until it is checked in.
  const repairAfterCheckin =
    !mayRepair && canManageRepairs && !!card.holder && !card.archived && !!onLogRepair;
  const blocked = pending.length > 0;
  const value = (v: string | null | undefined) => (v === undefined ? 'Loading…' : v || '–');

  return (
    <Screen testID="asset-card" refreshing={refreshing} onRefresh={() => void refresh()}>
      {header}

      {problem ? (
        <Banner tone="warning" title={problemText(problem).title}>
          {problemText(problem).body}
        </Banner>
      ) : null}

      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          assetId={card.id}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}

      <View style={{ flexDirection: 'row', gap: t.space[3] }}>
        {card.photoUrl ? (
          <Image
            source={{ uri: card.photoUrl }}
            accessibilityLabel={`Photo of ${card.title}`}
            style={{
              width: 72,
              height: 72,
              borderRadius: t.radius.lg,
              backgroundColor: t.colors.sunken,
            }}
            testID="card-photo"
          />
        ) : (
          <View
            accessible
            accessibilityLabel={card.photoUrl === undefined ? 'Loading the photo' : 'No photo'}
            testID="card-no-photo"
            style={{
              width: 72,
              height: 72,
              borderRadius: t.radius.lg,
              backgroundColor: t.colors.sunken,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <RNText style={[t.text.caption, { color: t.colors.muted }]}>
              {card.photoUrl === undefined ? '' : 'No photo'}
            </RNText>
          </View>
        )}
        <View style={{ flex: 1, gap: t.space[1] }}>
          <Text variant="title" testID="card-title">
            {card.title}
          </Text>
          {card.status ? (
            <Badge
              label={card.status.name}
              tone={stateTone(card.status.stateType)}
              testID="card-status"
            />
          ) : null}
          {card.holder ? (
            <Text testID="card-holder">
              {card.holder.type === 'person'
                ? `With ${card.holder.name}`
                : card.holder.type === 'location'
                  ? `Checked out to ${card.holder.name}`
                  : `Part of ${card.holder.name}`}
            </Text>
          ) : null}
          {card.due ? (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: t.space[2],
                alignItems: 'center',
              }}
            >
              <Text muted={!card.overdue} testID="card-due">{`Due ${formatDay(card.due)}`}</Text>
              {card.overdue ? <Badge label="Overdue" tone="danger" testID="card-overdue" /> : null}
            </View>
          ) : null}
        </View>
      </View>

      {card.archived ? (
        <Banner tone="warning" testID="card-archived">
          This asset is archived.
        </Banner>
      ) : null}

      <Card>
        <ListItem title="Location" subtitle={value(card.location)} testID="card-location" />
        <ListItem title="Model" subtitle={value(card.model)} testID="card-model" />
        <ListItem title="Category" subtitle={value(card.category)} testID="card-category" />
        <ListItem title="Serial" subtitle={card.serial || '–'} testID="card-serial" />
      </Card>

      <Card>
        <Text variant="title">Actions</Text>
        {!mayRepair && custody.length === 0 ? (
          <Text muted testID="card-no-actions">
            No actions you can take on this asset now. You can look it up.
          </Text>
        ) : null}
        {blocked && (custody.length > 0 || mayRepair) ? (
          <Text muted testID="card-blocked">
            An action for this asset is waiting to send. Send or discard it first.
          </Text>
        ) : null}
        {custody.map((k, i) => (
          <Button
            key={k}
            label={TITLES[k]}
            variant={i === 0 ? 'primary' : 'secondary'}
            size={i === 0 ? 'large' : 'regular'}
            disabled={blocked || !onAction}
            onPress={() => onAction?.(k, card)}
            testID={`card-action-${k}`}
          />
        ))}
        {mayRepair ? (
          <Button
            label="Log a repair"
            variant={custody.length === 0 ? 'primary' : 'secondary'}
            size={custody.length === 0 ? 'large' : 'regular'}
            disabled={blocked}
            onPress={() => onLogRepair?.(card)}
            testID="card-action-open_repair"
          />
        ) : null}
        {repairAfterCheckin ? (
          <Text muted testID="card-repair-after-checkin">
            To log a repair, check it in first: the check-in offers Log a repair.
          </Text>
        ) : null}
      </Card>

      {canReadRepairs && repairs && repairs.length > 0 ? (
        <Card>
          <Text variant="title">Repairs</Text>
          {repairs.slice(0, 5).map((r) => (
            <View key={r.id} style={{ gap: t.space[1] }} testID={`card-repair-${r.id}`}>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: t.space[2],
                  alignItems: 'center',
                }}
              >
                <Text>{r.title}</Text>
                <Badge
                  label={STATUS_LABELS[r.status ?? 'open']}
                  tone={isOpen(r) ? 'warning' : 'success'}
                  testID={`card-repair-${r.id}-status`}
                />
              </View>
              <Text muted variant="caption">
                {[
                  `Reported ${formatDay((r.reported_at ?? '').slice(0, 10))}`,
                  r.completed_at ? `done ${formatDay(r.completed_at.slice(0, 10))}` : null,
                  r.cost ? formatMoney(r.cost) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {isOpen(r) && canManageRepairs && onCloseRepair ? (
                <Button
                  label="Close repair"
                  variant="secondary"
                  size="regular"
                  disabled={blocked}
                  onPress={() => onCloseRepair(card, r)}
                  testID={`card-repair-${r.id}-close`}
                />
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      {photos?.checkout || photos?.checkin ? (
        <Card>
          <Text variant="title">Custody photos</Text>
          {photos.checkout ? (
            <PhotoRow
              title={`Last check-out, ${formatDay(photos.checkout.at.slice(0, 10))}${photos.checkout.who ? ` to ${photos.checkout.who}` : ''}`}
              urls={photos.checkout.urls}
              testID="card-checkout-photos"
            />
          ) : null}
          {photos.checkin ? (
            <PhotoRow
              title={`Last check-in, ${formatDay(photos.checkin.at.slice(0, 10))}`}
              urls={photos.checkin.urls}
              testID="card-checkin-photos"
            />
          ) : null}
        </Card>
      ) : null}

      <Button label="Scan next" variant="secondary" onPress={onBack} testID="card-scan-next" />
    </Screen>
  );
}

/** A row of custody photos (signed thumbnails; only photos the virus check passed). */
function PhotoRow({ title, urls, testID }: { title: string; urls: string[]; testID: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[1] }} testID={testID}>
      <Text muted variant="caption">
        {title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
        {urls.map((uri, i) => (
          <Image
            key={uri}
            source={{ uri }}
            accessibilityLabel={`${title}, photo ${i + 1} of ${urls.length}`}
            style={{
              width: 96,
              height: 96,
              borderRadius: t.radius.lg,
              backgroundColor: t.colors.sunken,
            }}
            testID={`${testID}-${i}`}
          />
        ))}
      </View>
    </View>
  );
}
