import type { TypedClient } from '@axemtra/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Text as RNText, StyleSheet, View } from 'react-native';
import { useI18n } from '@/i18n';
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
import type { OutboxValue } from '@/lib/outbox-context';
import { formatMoney, isOpen, type Repair, STATUS_LABELS } from '@/lib/repairs';
import { listAssetRepairs } from '@/lib/repairs-api';
import { type ReceiptConfirmation, receiptDetail } from '@/lib/receipt-api';
import { problemText, resolveCode, type ScanOutcome } from '@/lib/scan';
import { clock, scanTimings, type ScanTimings } from '@/lib/scan-timings';
import {
  alpha,
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  HeroCard,
  Icon,
  initials,
  Screen,
  SectionLabel,
  Text,
} from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { useTheme } from '@/ui/theme';
import { LicencesSection } from './LicencesSection';
import { instantDay } from '@/lib/time-zone';

type Problem = Exclude<ScanOutcome, { kind: 'asset' }>;

/**
 * MOB-03, the asset quick view (M3-SCAN-02): picture, tag, name, status, who has it and until when,
 * then location, model, category and serial, and the actions this user may take on it now (the
 * server's `allowed_actions`): **Check in**, **Check out** and **Transfer** open their sheet (0.3.3,
 * M3-FLOW-01); **Log a repair** opens the repair sheet (0.3.4, M3-FLOW-05). Below: the asset's open
 * and recent **Repairs** (each open one with **Close repair** for roles that manage repairs) and the
 * photos of its last check-out and last check-in. Since 0.5.1 the **Licences** it holds (`license:read`),
 * with **Add licence** and **Free seat** for `license:manage`, and a link to the holding person's
 * licences. An action of this asset still waiting in the retry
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
  canReadLicenses = false,
  canManageLicenses = false,
  onOpenPerson,
  onConfirmHere,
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
  outbox?: { snapshot: OutboxSnapshot; drain: () => Promise<void> } & Partial<
    Pick<OutboxValue, 'submit' | 'onSettled'>
  >;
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
  /** `license:read`: the card lists the licence seats the asset holds (0.5.1). */
  canReadLicenses?: boolean;
  /** `license:manage`: Add licence and Free seat on the card. */
  canManageLicenses?: boolean;
  /** Opens the person view of the holder (their licences). */
  onOpenPerson?: (id: string, name: string) => void;
  /** `asset:checkout` (ED-109): opens the hand-over screen of a hand-over waiting for its receiver. */
  onConfirmHere?: (assignmentId: string) => void;
  now?: () => number;
  timings?: ScanTimings;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [card, setCard] = useState<AssetCard | null>(() =>
    handoff ? cardFromResolve(handoff.result) : null,
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [photos, setPhotos] = useState<CustodyPhotos | null>(null);
  const [repairs, setRepairs] = useState<Repair[] | null>(null);
  // only a reported hand-over is read: whether it was marked as sorted
  const [report, setReport] = useState<ReceiptConfirmation | null>(null);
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

  // the report's words: of a report (who sorted it), and of one that was confirmed afterwards
  const answered =
    card?.handOver && card.handOver.state !== 'pending' ? card.handOver.assignmentId : null;
  useEffect(() => {
    setReport(null);
    if (!api || !answered) return;
    let current = true;
    receiptDetail(api, answered)
      .then((d) => current && setReport(d))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, answered, reloadSignal]);

  const [pulled, setPulled] = useState(0);
  const refresh = async () => {
    setRefreshing(true);
    setPulled((n) => n + 1);
    try {
      await load(null);
    } finally {
      if (live.current) setRefreshing(false);
    }
  };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <View style={{ flex: 1 }}>
        <BackLink
          label={i18n.t('assets.card.back')}
          accessibilityLabel={i18n.t('assets.card.backHint')}
          onPress={onBack}
          testID="card-back"
        />
      </View>
      <Text
        variant="title"
        mono
        style={{ fontSize: 15, lineHeight: 22, letterSpacing: 0.5 }}
        testID="card-tag"
      >
        {card?.tag ?? code}
      </Text>
      {/* Balances the back link so the tag sits in the middle. */}
      <View style={{ flex: 1 }} />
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
            <Button
              label={i18n.t('assets.card.scanAnother')}
              icon="maximize"
              onPress={onBack}
              testID="card-scan-next"
            />
          </>
        ) : (
          <View style={{ gap: t.space[2], alignItems: 'center' }}>
            <ActivityIndicator
              accessibilityLabel={i18n.t('assets.card.loading')}
              color={t.colors.primary.solid}
            />
            <Text muted>{i18n.t('assets.card.lookingUp')}</Text>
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
  const value = (v: string | null | undefined) =>
    v === undefined ? i18n.t('assets.card.loadingValue') : v || '–';

  // The actions: the first one is the gradient button, the others a two-column grid under it.
  const actions: Array<{ key: string; label: string; onPress: () => void; disabled: boolean }> = [
    ...custody.map((k) => ({
      key: k,
      label: TITLES[k],
      onPress: () => onAction?.(k, card),
      disabled: blocked || !onAction,
    })),
    ...(mayRepair
      ? [
          {
            key: 'open_repair',
            label: i18n.t('assets.card.logRepair'),
            onPress: () => onLogRepair?.(card),
            disabled: blocked,
          },
        ]
      : []),
  ];
  const [firstAction, ...moreActions] = actions;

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

      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
        {card.photoUrl ? (
          <Image
            source={{ uri: card.photoUrl }}
            accessibilityLabel={i18n.t('assets.card.photoOf', { title: card.title })}
            style={[
              styles.tile,
              { backgroundColor: t.colors.sunken, borderColor: t.colors.border },
            ]}
            testID="card-photo"
          />
        ) : (
          <View
            accessible
            accessibilityLabel={
              card.photoUrl === undefined
                ? i18n.t('assets.card.photoLoading')
                : i18n.t('assets.card.noPhoto')
            }
            testID="card-no-photo"
            style={[
              styles.tile,
              {
                backgroundColor: t.colors.raised,
                borderColor: t.colors.borderStrong,
                alignItems: 'center',
                justifyContent: 'center',
              },
            ]}
          >
            {card.photoUrl === undefined ? null : (
              <Icon name="box" size={36} color={t.colors.violet.text} />
            )}
          </View>
        )}
        <View style={{ flex: 1, gap: t.space[2] }}>
          <Text
            variant="title"
            style={{ ...t.font.bold, fontSize: 22, lineHeight: 28 }}
            testID="card-title"
          >
            {card.title}
          </Text>
          {card.status || card.overdue ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {card.status ? (
                <Badge
                  label={card.status.name}
                  tone={stateTone(card.status.stateType)}
                  testID="card-status"
                />
              ) : null}
              {card.due && card.overdue ? (
                <Badge label={i18n.t('assets.overdue')} tone="danger" testID="card-overdue" />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {card.holder ? (
        <HeroCard style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={[styles.holderMark, { backgroundColor: alpha(t.colors.brand.on, 0.2) }]}
          >
            {card.holder.type === 'person' ? (
              <RNText style={[t.font.bold, { color: t.colors.brand.on, fontSize: 16 }]}>
                {initials(card.holder.name)}
              </RNText>
            ) : (
              <Icon
                name={card.holder.type === 'location' ? 'map-pin' : 'package'}
                size={22}
                color={t.colors.brand.on}
              />
            )}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <RNText testID="card-holder" style={[t.font.bold, { color: t.colors.brand.on }]}>
              <RNText
                style={[
                  t.text.caption,
                  t.font.medium,
                  {
                    color: t.colors.brand.onMuted,
                    fontSize: 12,
                    textTransform: 'uppercase',
                    letterSpacing: 1,
                  },
                ]}
              >
                {card.holder.type === 'person'
                  ? i18n.t('assets.card.holder.person')
                  : card.holder.type === 'location'
                    ? i18n.t('assets.card.holder.location')
                    : i18n.t('assets.card.holder.asset')}
              </RNText>
              {'\n'}
              <RNText style={{ fontSize: 18, lineHeight: 24 }}>{card.holder.name}</RNText>
            </RNText>
            {card.due ? (
              <RNText
                testID="card-due"
                style={[t.text.caption, t.font.regular, { color: t.colors.brand.onMuted }]}
              >
                {i18n.t('assets.card.due', { date: formatDay(card.due) })}
              </RNText>
            ) : null}
          </View>
        </HeroCard>
      ) : card.due ? (
        <Text muted={!card.overdue} testID="card-due">
          {i18n.t('assets.card.due', { date: formatDay(card.due) })}
        </Text>
      ) : null}

      {card.holder?.type === 'person' && canReadLicenses && onOpenPerson ? (
        <View style={{ alignSelf: 'flex-start' }}>
          <Button
            label={i18n.t('assets.card.licencesOf', { name: card.holder.name })}
            variant="ghost"
            size="regular"
            icon="key"
            onPress={() => onOpenPerson(card.holder!.id, card.holder!.name)}
            accessibilityHint={i18n.t('assets.card.licencesHint')}
            testID="card-holder-licences"
          />
        </View>
      ) : null}

      {card.handOver?.state === 'accepted' ? (
        report?.comment ? (
          <Card testID="card-receipt">
            <Text>{i18n.t('custody.receipt.earlierReport', { comment: report.comment })}</Text>
          </Card>
        ) : null
      ) : card.handOver ? (
        <Card testID="card-receipt" style={{ gap: t.space[3] }}>
          {report?.sorted_at ? (
            <Text>
              {i18n.t('custody.receipt.sortedBy', {
                user: report.sorted_by?.name ?? '',
                date: i18n.formatDate(report.sorted_at),
              })}
            </Text>
          ) : (
            <>
              <Text>
                {card.handOver.state === 'declined'
                  ? i18n.t('custody.receipt.reported', { name: card.holder?.name ?? '' })
                  : i18n.t('custody.receipt.waiting')}
              </Text>
              {onConfirmHere ? (
                <Button
                  label={i18n.t('custody.receipt.confirmHere')}
                  variant="secondary"
                  size="regular"
                  onPress={() => onConfirmHere(card.handOver!.assignmentId)}
                  testID="card-confirm-here"
                />
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      {card.archived ? (
        <Banner tone="warning" testID="card-archived">
          {i18n.t('assets.card.archived')}
        </Banner>
      ) : null}

      <Card style={{ paddingVertical: t.space[1], gap: 0 }}>
        <Detail
          label={i18n.t('assets.card.detail.location')}
          value={value(card.location)}
          testID="card-location"
        />
        <Detail
          label={i18n.t('assets.card.detail.model')}
          value={value(card.model)}
          testID="card-model"
        />
        <Detail
          label={i18n.t('assets.card.detail.category')}
          value={value(card.category)}
          testID="card-category"
        />
        <Detail
          label={i18n.t('assets.card.detail.serial')}
          value={card.serial || '–'}
          mono
          last
          testID="card-serial"
        />
      </Card>

      <View style={{ gap: 10 }}>
        <SectionLabel>{i18n.t('assets.card.actions')}</SectionLabel>
        {!mayRepair && custody.length === 0 ? (
          <Text muted testID="card-no-actions">
            {i18n.t('assets.card.noActions')}
          </Text>
        ) : null}
        {blocked && (custody.length > 0 || mayRepair) ? (
          <Text muted testID="card-blocked">
            {i18n.t('assets.card.blocked')}
          </Text>
        ) : null}
        {firstAction ? (
          <Button
            label={firstAction.label}
            disabled={firstAction.disabled}
            onPress={firstAction.onPress}
            testID={`card-action-${firstAction.key}`}
          />
        ) : null}
        {moreActions.length > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {moreActions.map((a) => (
              <View key={a.key} style={{ flexGrow: 1, flexBasis: '45%' }}>
                <Button
                  label={a.label}
                  variant="secondary"
                  size="regular"
                  disabled={a.disabled}
                  onPress={a.onPress}
                  testID={`card-action-${a.key}`}
                />
              </View>
            ))}
          </View>
        ) : null}
        {repairAfterCheckin ? (
          <Text muted testID="card-repair-after-checkin">
            {i18n.t('assets.card.repairAfterCheckin')}
          </Text>
        ) : null}
      </View>

      {canReadRepairs && repairs && repairs.length > 0 ? (
        <Card style={{ gap: t.space[3] }}>
          <Text variant="title" style={{ fontSize: 15, lineHeight: 22 }}>
            {i18n.t('assets.card.repairs.title')}
          </Text>
          {repairs.slice(0, 5).map((r) => (
            <View key={r.id} style={{ gap: t.space[1] }} testID={`card-repair-${r.id}`}>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: t.space[2],
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ ...t.font.medium, flexShrink: 1, fontSize: 14 }}>{r.title}</Text>
                <Badge
                  label={STATUS_LABELS[r.status ?? 'open']}
                  tone={isOpen(r) ? 'warning' : 'success'}
                  testID={`card-repair-${r.id}-status`}
                />
              </View>
              <Text muted variant="caption">
                {[
                  i18n.t('assets.card.repairs.reported', {
                    date: formatDay(instantDay(r.reported_at)),
                  }),
                  r.completed_at
                    ? i18n.t('assets.card.repairs.done', {
                        date: formatDay(instantDay(r.completed_at)),
                      })
                    : null,
                  r.cost ? formatMoney(r.cost) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {isOpen(r) && canManageRepairs && onCloseRepair ? (
                <Button
                  label={i18n.t('assets.card.repairs.close')}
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

      {canReadLicenses ? (
        <LicencesSection
          api={api}
          holder={{ type: 'asset', id: card.id, label: card.tag, labelCode: card.labelCode }}
          outbox={
            outbox?.submit
              ? { snapshot: outbox.snapshot, submit: outbox.submit, onSettled: outbox.onSettled }
              : undefined
          }
          canManage={canManageLicenses && !card.archived}
          reloadSignal={reloadSignal + pulled}
          testID="card-licences"
        />
      ) : null}

      {photos?.checkout || photos?.checkin ? (
        <Card style={{ gap: t.space[3] }}>
          <Text variant="title" style={{ fontSize: 15, lineHeight: 22 }}>
            {i18n.t('assets.card.photos.title')}
          </Text>
          {photos.checkout ? (
            <PhotoRow
              title={
                photos.checkout.who
                  ? i18n.t('assets.card.photos.lastCheckoutTo', {
                      date: formatDay(instantDay(photos.checkout.at)),
                      who: photos.checkout.who,
                    })
                  : i18n.t('assets.card.photos.lastCheckout', {
                      date: formatDay(instantDay(photos.checkout.at)),
                    })
              }
              urls={photos.checkout.urls}
              testID="card-checkout-photos"
            />
          ) : null}
          {photos.checkin ? (
            <PhotoRow
              title={i18n.t('assets.card.photos.lastCheckin', {
                date: formatDay(instantDay(photos.checkin.at)),
              })}
              urls={photos.checkin.urls}
              testID="card-checkin-photos"
            />
          ) : null}
        </Card>
      ) : null}

      <Button
        label={i18n.t('assets.card.scanNext')}
        variant="secondary"
        icon="maximize"
        onPress={onBack}
        testID="card-scan-next"
      />
    </Screen>
  );
}

/** One key and value of the details card ("Location  Room 204"), read as one line. */
function Detail({
  label,
  value,
  mono,
  last,
  testID,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
  testID?: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  return (
    <View
      accessible
      accessibilityLabel={i18n.t('assets.card.detail.line', { label, value })}
      testID={testID}
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: t.space[3],
        minHeight: t.size.touch,
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.colors.border,
      }}
    >
      <RNText style={[t.text.body, t.font.regular, { color: t.colors.muted, fontSize: 14 }]}>
        {label}
      </RNText>
      <RNText
        style={[
          t.text.body,
          mono ? t.font.monoSemibold : t.font.semibold,
          { color: t.colors.text, fontSize: 14, textAlign: 'end', flexShrink: 1 },
        ]}
      >
        {value}
      </RNText>
    </View>
  );
}

/** A row of custody photos (signed thumbnails; only photos the virus check passed). */
function PhotoRow({ title, urls, testID }: { title: string; urls: string[]; testID: string }) {
  const t = useTheme();
  const i18n = useI18n();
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
            accessibilityLabel={i18n.t('assets.card.photos.label', {
              title,
              n: i18n.formatNumber(i + 1),
              total: i18n.formatNumber(urls.length),
            })}
            style={{
              width: 96,
              height: 96,
              borderRadius: t.radius.tile,
              backgroundColor: t.colors.sunken,
            }}
            testID={`${testID}-${i}`}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { width: 76, height: 76, borderRadius: 18, borderWidth: 1 },
  holderMark: {
    width: 48,
    aspectRatio: 1,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
