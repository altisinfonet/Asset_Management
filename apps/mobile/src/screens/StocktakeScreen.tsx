import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  Text as RNText,
  View,
} from 'react-native';
import { isOtherDone } from '@/lib/actions';
import { NetworkError } from '@/lib/auth-client';
import { rememberLabel, SCANNED_LABEL, sentenceStart, shownCode } from '@/lib/label-names';
import type { OutboxEntry, SubmitOutcome } from '@/lib/outbox';
import type { OutboxValue } from '@/lib/outbox-context';
import { problemOf } from '@/lib/problem';
import {
  canChangeAssets,
  canMove,
  checkInState,
  type CompleteResult,
  completeBody,
  completedText,
  type Decided,
  type Decision,
  decisionAllowed,
  decisionCounts,
  decisionsFor,
  EMPTY_COUNTS,
  explainStocktakeFailure,
  type Feedback,
  foundLine,
  isOpen,
  itemLabel,
  lastDetail,
  type ListKey,
  type MarkResult,
  missingAtFinish,
  outcomeWord,
  progressOf,
  type ScanResult,
  scanFeedback,
  scanText,
  scopeLine,
  type Stocktake,
  type StocktakeCounts,
  type StocktakeItem,
  type UnexpectedReason,
  unexpectedQuestion,
} from '@/lib/stocktake';
import type { StocktakeMemoryValue } from '@/lib/stocktake-context';
import {
  cancelDraft,
  completeDraft,
  flagDraft,
  getStocktake,
  getVariance,
  listItems,
  markDraft,
  scanDraft,
  stocktakeKey,
} from '@/lib/stocktake-api';
import { Segmented } from '@/ui/controls';
import {
  alpha,
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  IconTile,
  Screen,
  SectionLabel,
  Text,
  TextField,
} from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { ScanStrip } from '@/ui/ScanStrip';
import { type Theme, useTheme } from '@/ui/theme';

/**
 * MOB-06, the counting screen of one stocktake (M3-STK-02).
 *
 * - **Header**: the name, the progress ("62%  34 of 55 found") and four counters, **Expected** (not yet
 *   counted), **Found**, **Missing**, **Unexpected** (with the unknown codes), that switch the list.
 * - **Scanner strip** (ED-49's ScanStrip): each label read is sent at once as its own scan (`POST
 *   .../scans`, a key per scan, through the retry queue) and the strip is free for the next label at
 *   once; the answer sets the counts (the server's, never counted on the phone), the **Last:** line
 *   (tap: the asset card) and a haptic (found: success; a repeat or unexpected: warning; unknown:
 *   error). A scan without an answer is saved ("will be counted when back online") and the counts
 *   follow when the queue sends it. A second scan of the same asset, by anyone, changes nothing.
 * - **The list**: a virtualized page-by-page list of the chosen counter; Expected rows have big
 *   **Found** / **Missing** buttons, Missing rows **Found** / **Not counted**. Rows are memoized and a
 *   scan answer only removes or adds its own row: no refetch per scan.
 * - **Unexpected**: the sheet "AT-00911 is registered in Gym. [Move to Library] [Ignore] [Flag]"; the
 *   choice is kept on the phone (it survives the app being killed) and sent with Submit. A checked-out
 *   asset found here (ED-54): "MOB00019 is checked out to Julie Dahl, but it was found here." with its
 *   due date or Overdue, [Check in here] (needs asset:checkin and a place) instead of Move; one
 *   registered inside the counted place is never moved to it. **Flag for review** is sent to the server
 *   at once through the queue (and cleared the same way when another choice replaces it).
 * - **Finish…**: the variance (found, missing, unexpected, unknown), "mark the N missing as lost" (only
 *   for a role that changes assets), the flagged items' warning, **Submit** (complete) or **Keep open**;
 *   **Cancel the stocktake** (asked twice).
 */

type Phase = 'count' | 'finish' | 'done';

interface Haptic {
  success(): void;
  warning(): void;
  error(): void;
}

const haptics: Haptic = {
  success: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  warning: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  },
  error: () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
  },
};

interface Last {
  label: string;
  /** The label is words ("the scanned label"), not a tag or code: not set in the code font. */
  plain?: boolean;
  word: string;
  tone: 'success' | 'warning' | 'danger' | 'info';
  /** What the asset card opens with (none for an unknown code or a scan not sent yet). */
  code: string | null;
  /** The sentence announced with it. */
  text: string;
  /** After the label: "checked out to Julie Dahl, found here". */
  detail?: string | null;
}

const COUNTERS: Array<{ key: ListKey; label: string }> = [
  { key: 'pending', label: 'Expected' },
  { key: 'found', label: 'Found' },
  { key: 'missing', label: 'Missing' },
  { key: 'unexpected', label: 'Unexp.' },
];

const counterValue = (c: StocktakeCounts, key: ListKey) =>
  key === 'unexpected' ? c.unexpected + c.unknown : c[key];

/** Throttle of the drains a queued scan starts (the provider drains on its own as well). */
const DRAIN_KICK_MS = 10_000;

export function StocktakeScreen({
  api,
  stocktakeId,
  outbox,
  memory,
  permissions,
  active = true,
  onBack,
  onDone,
  onOpenAsset,
  onViewQueue,
  feedback = haptics,
}: {
  api: TypedClient | null;
  stocktakeId: string;
  outbox: OutboxValue;
  memory: StocktakeMemoryValue;
  permissions: readonly string[];
  /** The screen is in front (the camera runs only then). */
  active?: boolean;
  onBack: () => void;
  /** Submitted or cancelled: back to the list. */
  onDone: () => void;
  onOpenAsset?: (code: string) => void;
  onViewQueue?: () => void;
  feedback?: Haptic;
}) {
  const t = useTheme();
  const [stocktake, setStocktake] = useState<Stocktake | null>(null);
  const [loadError, setLoadError] = useState<null | 'offline' | 'gone' | 'error'>(null);
  const [counts, setCounts] = useState<StocktakeCounts>(EMPTY_COUNTS);
  const [list, setList] = useState<ListKey>('pending');
  const [items, setItems] = useState<StocktakeItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [last, setLast] = useState<Last | null>(null);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  const [closed, setClosed] = useState(false);
  const [sheet, setSheet] = useState<StocktakeItem | null>(null);
  const [phase, setPhase] = useState<Phase>('count');

  const live = useRef(true);
  const listRef = useRef<ListKey>('pending');
  listRef.current = list;
  const stocktakeRef = useRef<Stocktake | null>(null);
  stocktakeRef.current = stocktake;
  /** Codes sent or saved and not answered yet (a repeat of one is not sent again). */
  const inFlight = useRef(new Set<string>());
  const page = useRef(0);
  const lastKick = useRef(0);
  const feedbackRef = useRef(feedback);
  feedbackRef.current = feedback;
  // The queue's value changes with every snapshot; the callbacks the rows get must not (no re-render
  // storm while scanning), so they read it through a ref.
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const decisions = memory.decisionsOf(stocktakeId);
  const decisionsRef = useRef(decisions);
  decisionsRef.current = decisions;

  // ---- reading ------------------------------------------------------------------------------------

  const loadStocktake = useCallback(async () => {
    if (!api) {
      setLoadError('offline');
      return;
    }
    try {
      const s = await getStocktake(api, stocktakeId);
      if (!live.current) return;
      setStocktake(s);
      setCounts(s.counts);
      setLoadError(null);
      if (!isOpen(s)) setClosed(true);
    } catch (err) {
      if (!live.current) return;
      if (err instanceof NetworkError) setLoadError('offline');
      else {
        const status = problemOf(err)?.status;
        setLoadError(status === 404 || status === 403 ? 'gone' : 'error');
      }
    }
  }, [api, stocktakeId]);

  const loadList = useCallback(
    async (which: ListKey, cursor: string | null) => {
      if (!api) {
        setListState('failed');
        return;
      }
      const ticket = cursor ? page.current : ++page.current;
      if (!cursor) setListState('loading');
      try {
        const got = await listItems(api, stocktakeId, which, cursor);
        if (!live.current || ticket !== page.current || listRef.current !== which) return;
        setItems((prev) => {
          if (!cursor) return got.items;
          const seen = new Set(prev.map((i) => i.id));
          return [...prev, ...got.items.filter((i) => !seen.has(i.id))];
        });
        setNext(got.next);
        setListState('ready');
      } catch {
        if (live.current && ticket === page.current) setListState('failed');
      }
    },
    [api, stocktakeId],
  );

  useEffect(() => {
    void loadStocktake();
  }, [loadStocktake]);

  useEffect(() => {
    void loadList(list, null);
  }, [list, loadList]);

  // The person is in this session: reopened if the app is killed (M3-STK-02 resume).
  // Once per opening: Back clears it on purpose and must not see it set again.
  const { setCurrent, forget } = memory;
  const entered = useRef(false);
  const open = !!stocktake && isOpen(stocktake);
  useEffect(() => {
    if (!memory.ready || !open || entered.current) return;
    entered.current = true;
    void setCurrent(stocktakeId);
  }, [memory.ready, open, stocktakeId, setCurrent]);

  // ---- answers --------------------------------------------------------------------------------------

  /** A row leaves the shown list (counted) or joins it (a new find of this list). */
  const placeRow = useCallback((item: StocktakeItem) => {
    const shown = listRef.current;
    const belongs =
      (shown === 'pending' && item.result === 'pending') ||
      (shown === 'found' && item.result === 'found') ||
      (shown === 'missing' && item.result === 'missing') ||
      (shown === 'unexpected' && (item.result === 'unexpected' || item.result === 'unknown'));
    setItems((prev) => {
      const at = prev.findIndex((i) => i.id === item.id);
      if (belongs) {
        if (at >= 0) {
          const copy = prev.slice();
          copy[at] = item;
          return copy;
        }
        return [item, ...prev];
      }
      return at >= 0 ? prev.filter((i) => i.id !== item.id) : prev;
    });
  }, []);

  const onScanAnswer = useCallback(
    (result: ScanResult, fromQueue: boolean) => {
      if (!live.current) return;
      setCounts(result.counts);
      const tone =
        result.outcome === 'unknown'
          ? 'danger'
          : result.outcome === 'found' && !result.duplicate
            ? 'success'
            : 'warning';
      setLast({
        label: itemLabel(result.item),
        word: outcomeWord(result),
        tone,
        code: result.item.asset_id ? (result.item.asset_tag ?? result.item.code) : null,
        text: scanText(result),
        detail: lastDetail(result),
      });
      const kind: Feedback = scanFeedback(result);
      feedbackRef.current[kind]();
      placeRow(result.item);
      if (
        !fromQueue &&
        result.outcome === 'unexpected' &&
        !decisionsRef.current[result.item.id] &&
        isOpen(stocktakeRef.current ?? { status: 'open' })
      ) {
        setSheet(result.item);
      }
    },
    [placeRow],
  );

  const refused = useCallback((err: unknown) => {
    const explained = explainStocktakeFailure(err);
    if (problemOf(err)?.code === 'stocktake-closed') setClosed(true);
    if (live.current) setNotice({ title: explained.title, body: explained.body });
    feedbackRef.current.error();
  }, []);

  // Answers of what the queue sends later (a scan saved offline): the counts follow.
  const onSettled = outbox.onSettled;
  useEffect(() => {
    if (!onSettled) return;
    return onSettled((entry: OutboxEntry, outcome: SubmitOutcome) => {
      if (entry.ref !== stocktakeId) return;
      if (entry.kind === 'stocktake-scan') {
        inFlight.current.delete(String(entry.body.code));
        if (outcome.status === 'done' && isOtherDone(outcome.done)) {
          const result = outcome.done.data as ScanResult;
          rememberLabel(String(entry.body.code), result.item.asset_tag);
          onScanAnswer(result, true);
        } else if (outcome.status === 'refused') refused(outcome.error);
      } else if (entry.kind === 'stocktake-mark' || entry.kind === 'stocktake-flag') {
        if (outcome.status === 'done' && isOtherDone(outcome.done) && live.current) {
          const r = outcome.done.data as MarkResult;
          setCounts(r.counts);
          if (entry.kind === 'stocktake-flag') placeRow(r.item);
        } else if (outcome.status === 'refused' && entry.kind === 'stocktake-flag') {
          refused(outcome.error);
        }
      }
    });
  }, [onSettled, stocktakeId, onScanAnswer, refused, placeRow]);

  const kickDrain = useCallback(() => {
    const now = Date.now();
    const box = outboxRef.current;
    if (box.snapshot.draining || now - lastKick.current < DRAIN_KICK_MS) return;
    lastKick.current = now;
    void box.drain();
  }, []);

  // ---- scanning -------------------------------------------------------------------------------------

  const scan = useCallback(
    (code: string) => {
      const s = stocktakeRef.current;
      if (closed || (s && !isOpen(s))) {
        setNotice({
          title: 'Stocktake closed',
          body: 'This stocktake was completed or cancelled; nothing more can be counted in it.',
        });
        feedbackRef.current.error();
        return;
      }
      // Until the answer names it, a label code reads "the scanned label" (or the tag an earlier
      // answer told); a typed tag or a barcode stays as is (B.51).
      const label = shownCode(code);
      const plain = label === SCANNED_LABEL;
      const start = sentenceStart(label);
      if (inFlight.current.has(code)) {
        setLast({
          label,
          plain,
          word: 'Already saved',
          tone: 'info',
          code: null,
          text: `${start} is already saved and is counted when it reaches the server.`,
        });
        feedbackRef.current.warning();
        return;
      }
      inFlight.current.add(code);
      setLast({ label, plain, word: 'Sending…', tone: 'info', code: null, text: `${start} sent.` });
      void (async () => {
        let outcome: SubmitOutcome;
        try {
          outcome = await outboxRef.current.submit(
            scanDraft({
              stocktakeId,
              stocktakeName: s?.name ?? 'the stocktake',
              code,
              key: Crypto.randomUUID(),
            }),
          );
        } catch (err) {
          inFlight.current.delete(code);
          refused(err);
          return;
        }
        if (outcome.status === 'done') {
          inFlight.current.delete(code);
          if (isOtherDone(outcome.done)) {
            const result = outcome.done.data as ScanResult;
            rememberLabel(code, result.item.asset_tag);
            onScanAnswer(result, false);
          }
        } else if (outcome.status === 'queued') {
          // Kept with its key: counted (once) when the queue sends it.
          if (!live.current) return;
          setLast({
            label,
            plain,
            word: 'Saved',
            tone: 'warning',
            code: null,
            text: `No connection: ${label} is saved and will be counted when back online.`,
          });
          feedbackRef.current.warning();
          if (outcome.entry.error?.code === 'behind') kickDrain();
        } else {
          inFlight.current.delete(code);
          if (!live.current) return;
          const explained = explainStocktakeFailure(outcome.error);
          setLast({
            label,
            plain,
            word: explained.title,
            tone: 'danger',
            code: null,
            text: `${start}: ${explained.body}`,
          });
          refused(outcome.error);
        }
      })();
    },
    [closed, stocktakeId, onScanAnswer, refused, kickDrain],
  );

  // ---- marks ----------------------------------------------------------------------------------------

  const mark = useCallback(
    (item: StocktakeItem, result: 'found' | 'missing' | 'pending') => {
      const s = stocktakeRef.current;
      // The row moves at once; the counts come with the answer.
      placeRow({ ...item, result });
      void (async () => {
        let outcome: SubmitOutcome;
        try {
          outcome = await outboxRef.current.submit(
            markDraft({
              stocktakeId,
              stocktakeName: s?.name ?? 'the stocktake',
              item,
              result,
              key: Crypto.randomUUID(),
            }),
          );
        } catch (err) {
          placeRow(item);
          refused(err);
          return;
        }
        if (!live.current) return;
        if (outcome.status === 'done') {
          if (isOtherDone(outcome.done)) {
            const r = outcome.done.data as MarkResult;
            setCounts(r.counts);
            placeRow(r.item);
          }
          if (result !== 'pending') {
            feedbackRef.current[result === 'found' ? 'success' : 'warning']();
          }
        } else if (outcome.status === 'queued') {
          setNotice({
            title: 'Saved on this phone',
            body: `${itemLabel(item)} is marked when the connection is back. Nothing is applied twice.`,
          });
          if (outcome.entry.error?.code === 'behind') kickDrain();
        } else {
          placeRow(item);
          refused(outcome.error);
        }
      })();
    },
    [stocktakeId, placeRow, refused, kickDrain],
  );

  const openSheet = useCallback((item: StocktakeItem) => setSheet(item), []);

  /** Flag for review (or clear it) on the server, through the queue in order with the scans. */
  const sendFlag = useCallback(
    (item: StocktakeItem, flagged: boolean) => {
      const s = stocktakeRef.current;
      placeRow({ ...item, flagged });
      void (async () => {
        let outcome: SubmitOutcome;
        try {
          outcome = await outboxRef.current.submit(
            flagDraft({
              stocktakeId,
              stocktakeName: s?.name ?? 'the stocktake',
              item,
              flagged,
              key: Crypto.randomUUID(),
            }),
          );
        } catch (err) {
          refused(err);
          return;
        }
        if (!live.current) return;
        if (outcome.status === 'done') {
          if (isOtherDone(outcome.done)) {
            const r = outcome.done.data as MarkResult;
            setCounts(r.counts);
            placeRow(r.item);
          }
        } else if (outcome.status === 'queued') {
          if (outcome.entry.error?.code === 'behind') kickDrain();
        } else {
          placeRow(item);
          refused(outcome.error);
        }
      })();
    },
    [stocktakeId, placeRow, refused, kickDrain],
  );

  const decide = (item: StocktakeItem, action: Decision) => {
    const reason = item.unexpected_reason ?? null;
    // Never a choice the item does not offer (Move for a checked-out or in-place asset).
    if (!decisionAllowed(action, reason)) return;
    const before = decisions[item.id]?.action ?? null;
    void memory.decide(stocktakeId, item.id, action, itemLabel(item), reason);
    setSheet(null);
    if (action === 'flag') {
      if (!item.flagged) sendFlag(item, true);
    } else if (item.flagged || before === 'flag') {
      sendFlag(item, false);
    }
  };

  // ---- render ---------------------------------------------------------------------------------------

  const waiting = outbox.snapshot.entries.filter(
    (e) => e.assetId === stocktakeKey(stocktakeId) && e.kind === 'stocktake-scan',
  ).length;
  const counting = !closed && (!stocktake || isOpen(stocktake));
  const progress = stocktake ? progressOf(counts) : 0;

  const backBar = (title: string, onPress: () => void, testID: string) => (
    <View style={{ gap: t.space[1] }}>
      <BackLink label="Back" accessibilityLabel="Back" onPress={onPress} testID={testID} />
      <Text variant="heading" testID="stocktake-title">
        {title}
      </Text>
    </View>
  );

  const leave = () => {
    // Left on purpose: not reopened at the next start (it stays open on the server and in the list).
    void setCurrent(null);
    onBack();
  };

  if (loadError && !stocktake) {
    return (
      <Screen testID="stocktake-screen">
        {backBar('Stocktake', leave, 'stocktake-back')}
        {loadError === 'offline' ? (
          <Banner tone="warning" title="No connection to the server" testID="stocktake-offline">
            The stocktake could not be read. Try again when the connection is back.
          </Banner>
        ) : loadError === 'gone' ? (
          <Banner tone="warning" title="Stocktake not found" testID="stocktake-gone">
            This stocktake does not exist, or it is outside your locations.
          </Banner>
        ) : (
          <Banner tone="danger" title="Could not load the stocktake" testID="stocktake-error">
            Try again.
          </Banner>
        )}
        <Button
          label="Try again"
          variant="secondary"
          onPress={() => void loadStocktake()}
          testID="stocktake-retry"
        />
        {loadError === 'gone' ? (
          <Button
            label="Forget it on this phone"
            variant="ghost"
            onPress={() => {
              void forget(stocktakeId);
              onDone();
            }}
            testID="stocktake-forget"
          />
        ) : null}
      </Screen>
    );
  }

  if (phase !== 'count' && stocktake) {
    return (
      <FinishView
        api={api}
        stocktake={stocktake}
        counts={counts}
        decisions={decisions}
        permissions={permissions}
        outbox={outbox}
        waiting={waiting}
        phase={phase}
        setPhase={setPhase}
        onCounts={setCounts}
        onForget={() => forget(stocktakeId)}
        onDone={onDone}
        header={backBar(stocktake.name, () => setPhase('count'), 'finish-back')}
      />
    );
  }

  const header = (
    <View style={{ gap: t.space[3], paddingBottom: t.space[3] }}>
      {backBar(stocktake?.name ?? 'Stocktake', leave, 'stocktake-back')}
      {stocktake ? (
        <Card style={{ gap: t.space[2] }}>
          <View
            accessible
            accessibilityLabel={`${progress} percent. ${foundLine(counts)}.`}
            style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.space[2] }}
            testID="stocktake-progress"
          >
            <RNText style={[t.text.heading, t.font.bold, { color: t.colors.text }]}>
              {`${progress}%`}
            </RNText>
            <RNText style={[t.text.body, t.font.medium, { color: t.colors.muted }]}>
              {foundLine(counts)}
            </RNText>
          </View>
          <ProgressBar percent={progress} />
          {scopeLine(stocktake) ? (
            <Text muted variant="caption">
              {scopeLine(stocktake)}
            </Text>
          ) : null}
        </Card>
      ) : (
        <ActivityIndicator
          accessibilityLabel="Loading the stocktake"
          color={t.colors.primary.solid}
        />
      )}

      <View
        accessibilityRole="tablist"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}
      >
        {COUNTERS.map((c) => (
          <Counter
            key={c.key}
            t={t}
            label={c.label}
            value={counterValue(counts, c.key)}
            selected={list === c.key}
            onPress={() => {
              if (list !== c.key) {
                setItems([]);
                setNext(null);
                setList(c.key);
              }
            }}
            testID={`count-${c.key}`}
          />
        ))}
      </View>

      <OutboxBanner
        snapshot={outbox.snapshot}
        assetId={stocktakeKey(stocktakeId)}
        onRetry={() => void outbox.drain()}
        onView={() => onViewQueue?.()}
      />

      {closed ? (
        <Banner tone="info" title="This stocktake is closed" testID="stocktake-closed">
          {stocktake?.status === 'cancelled'
            ? 'It was cancelled. Nothing more can be counted in it.'
            : 'It was completed. Nothing more can be counted in it.'}
        </Banner>
      ) : null}

      {counting ? (
        <Card>
          <ScanStrip
            label="Scan the labels"
            hint="Each label is counted as soon as it is read. Keep scanning."
            manualLabel="Tag or code"
            onCode={scan}
            active={active && phase === 'count' && !sheet}
            testID="stocktake-strip"
          />
          {last ? (
            <Pressable
              accessibilityRole={last.code && onOpenAsset ? 'button' : 'text'}
              accessibilityLabel={`Last: ${last.label} ${last.word}. ${last.text}`}
              accessibilityHint={last.code ? 'Opens the asset card' : undefined}
              accessibilityLiveRegion="polite"
              disabled={!last.code || !onOpenAsset}
              onPress={() => last.code && onOpenAsset?.(last.code)}
              testID="stocktake-last"
              style={{
                minHeight: t.size.touch,
                flexDirection: 'row',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: t.space[2],
              }}
            >
              <RNText style={[t.text.body, t.font.regular, { color: t.colors.text }]}>
                {'Last: '}
                <RNText style={last.plain ? t.font.semibold : t.font.monoSemibold}>
                  {last.label}
                </RNText>
                {last.detail ? `: ${last.detail}` : ''}
              </RNText>
              <Badge
                label={last.word}
                tone={last.tone === 'info' ? 'primary' : last.tone}
                testID="stocktake-last-word"
              />
            </Pressable>
          ) : null}
          {waiting > 0 ? (
            <Text muted variant="caption" testID="stocktake-waiting">
              {`${waiting} ${waiting === 1 ? 'scan' : 'scans'} saved on this phone: counted when back online.`}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {notice ? (
        <Banner tone="warning" title={notice.title} testID="stocktake-notice">
          {notice.body}
        </Banner>
      ) : null}

      {stocktake ? (
        <Button
          label={counting ? 'Finish…' : 'Summary'}
          variant="secondary"
          onPress={() => setPhase('finish')}
          accessibilityHint="Shows what was found and missing before submitting"
          testID="stocktake-finish"
        />
      ) : null}

      <SectionLabel>
        {
          {
            pending: 'Expected, not yet scanned',
            found: 'Found',
            missing: 'Missing',
            unexpected: 'Unexpected and unknown',
          }[list]
        }
      </SectionLabel>
    </View>
  );

  return (
    <Screen scroll={false} testID="stocktake-screen">
      <FlatList
        style={{ flex: 1 }}
        data={items}
        keyExtractor={keyOf}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ItemRow
            item={item}
            list={list}
            decision={shownDecision(item, decisions[item.id])}
            counting={counting}
            onMark={mark}
            onOpen={openSheet}
          />
        )}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (next && listState === 'ready') void loadList(list, next);
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void Promise.all([loadStocktake(), loadList(list, null)]).finally(() =>
                setRefreshing(false),
              );
            }}
            tintColor={t.colors.primary.solid}
            colors={[t.colors.primary.solid]}
          />
        }
        ListEmptyComponent={
          listState === 'loading' ? (
            <ActivityIndicator
              accessibilityLabel="Loading the list"
              color={t.colors.primary.solid}
            />
          ) : listState === 'failed' ? (
            <Text muted testID="stocktake-list-failed">
              The list could not be read. Scanning still works: scans are saved and counted when the
              connection is back.
            </Text>
          ) : (
            <Text muted testID="stocktake-list-empty">
              {
                {
                  pending: 'Every expected asset has been counted.',
                  found: 'Nothing found yet.',
                  missing: 'Nothing marked missing.',
                  unexpected: 'Nothing unexpected so far.',
                }[list]
              }
            </Text>
          )
        }
        ListFooterComponent={
          next && listState === 'ready' ? (
            <ActivityIndicator
              accessibilityLabel="Loading more"
              color={t.colors.primary.solid}
              style={{ margin: t.space[3] }}
            />
          ) : undefined
        }
      />
      {sheet && stocktake ? (
        <UnexpectedSheet
          item={sheet}
          stocktake={stocktake}
          permissions={permissions}
          decided={decisions[sheet.id] ?? null}
          onDecide={(action) => decide(sheet, action)}
          onOpenAsset={
            onOpenAsset && sheet.asset_tag
              ? () => {
                  const tag = sheet.asset_tag!;
                  setSheet(null);
                  onOpenAsset(tag);
                }
              : undefined
          }
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Screen>
  );
}

const keyOf = (item: StocktakeItem) => item.id;

// ---- progress bar -----------------------------------------------------------------------------------

/**
 * The progress bar of the component sheet (0.3.6): mint to sky on a hairline track. Graphical: the
 * percent and "34 of 55 found" next to it say the same, so it is hidden from the screen reader.
 */
export function ProgressBar({ percent }: { percent: number }) {
  const t = useTheme();
  const share = Math.max(0, Math.min(100, percent));
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        height: 10,
        borderRadius: t.radius.full,
        backgroundColor: t.colors.border,
        overflow: 'hidden',
      }}
    >
      {share > 0 ? (
        <LinearGradient
          colors={[t.colors.primary.solid, t.colors.info.solid]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ width: `${share}%`, height: '100%', borderRadius: t.radius.full }}
        />
      ) : null}
    </View>
  );
}

// ---- counters ---------------------------------------------------------------------------------------

function Counter({
  t,
  label,
  value,
  selected,
  onPress,
  testID,
}: {
  t: Theme;
  label: string;
  value: number;
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={`${label} ${value}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: t.size.touch,
        paddingHorizontal: 14,
        borderRadius: t.radius.full,
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: selected ? t.colors.primary.solid : t.colors.borderStrong,
        backgroundColor: selected ? t.colors.primary.subtle : 'transparent',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <RNText
        style={[
          t.text.caption,
          selected ? t.font.semibold : t.font.medium,
          { fontSize: 14, color: selected ? t.colors.primary.text : t.colors.text },
        ]}
      >
        {`${label} `}
        <RNText style={t.font.bold}>{String(value)}</RNText>
      </RNText>
    </Pressable>
  );
}

// ---- one row ------------------------------------------------------------------------------------------

const DECISION_WORDS: Record<Decision, string> = {
  move: 'To move',
  check_in: 'To check in',
  ignore: 'Ignored',
  flag: 'Flagged',
};

/**
 * The choice a row shows: the one made on this phone when the item allows it (a Move remembered
 * before the item read as checked out is not shown), else Flagged when it is flagged on the server.
 */
function shownDecision(item: StocktakeItem, decided: Decided | undefined): Decision | null {
  if (decided && decisionAllowed(decided.action, item.unexpected_reason)) return decided.action;
  return item.flagged ? 'flag' : null;
}

/** A row of the list: memoized, so a scan re-renders only the row it changes. */
const ItemRow = memo(function ItemRow({
  item,
  list,
  decision,
  counting,
  onMark,
  onOpen,
}: {
  item: StocktakeItem;
  list: ListKey;
  decision: Decision | null;
  counting: boolean;
  onMark: (item: StocktakeItem, result: 'found' | 'missing' | 'pending') => void;
  onOpen: (item: StocktakeItem) => void;
}) {
  const t = useTheme();
  const label = itemLabel(item);
  const detail =
    item.result === 'unknown'
      ? 'No asset you can see has this code'
      : [
          item.asset_name,
          item.result === 'unexpected' && item.unexpected_reason === 'checked_out'
            ? `checked out to ${item.checked_out?.holder_name ?? 'someone'}`
            : item.result === 'unexpected' && item.expected_location_name
              ? `registered in ${item.expected_location_name}`
              : null,
          item.result === 'found' && item.counted_by_name ? `by ${item.counted_by_name}` : null,
        ]
          .filter(Boolean)
          .join(' · ');
  const body = (
    <View style={{ gap: 2 }}>
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], flexWrap: 'wrap' }}
      >
        <RNText style={[t.text.body, t.font.monoSemibold, { color: t.colors.text, fontSize: 15 }]}>
          {label}
        </RNText>
        {item.result === 'unknown' ? <Badge label="Unknown" tone="danger" /> : null}
        {item.result === 'unexpected' ? (
          <Badge
            label={decision ? DECISION_WORDS[decision] : 'Choose'}
            tone={decision ? 'neutral' : 'warning'}
            testID={`item-${item.id}-decision`}
          />
        ) : null}
        {item.method === 'manual' ? <Badge label="By hand" tone="neutral" /> : null}
      </View>
      {detail ? (
        <RNText style={[t.text.caption, t.font.regular, { color: t.colors.muted }]}>
          {detail}
        </RNText>
      ) : null}
    </View>
  );
  const style = {
    paddingVertical: t.space[3],
    borderBottomColor: t.colors.border,
    borderBottomWidth: 1,
    gap: t.space[2],
  };
  if (item.result === 'unexpected') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, unexpected${decision ? `, ${DECISION_WORDS[decision]}` : ''}`}
        accessibilityHint="Choose what to do with it"
        onPress={() => onOpen(item)}
        testID={`item-${item.id}`}
        style={({ pressed }) => [style, { minHeight: t.size.touch, opacity: pressed ? 0.7 : 1 }]}
      >
        {body}
      </Pressable>
    );
  }
  const buttons =
    counting && list === 'pending'
      ? [
          { result: 'found' as const, label: 'Found', variant: 'primary' as const },
          { result: 'missing' as const, label: 'Missing', variant: 'secondary' as const },
        ]
      : counting && list === 'missing'
        ? [
            { result: 'found' as const, label: 'Found', variant: 'primary' as const },
            { result: 'pending' as const, label: 'Not counted', variant: 'secondary' as const },
          ]
        : [];
  return (
    <View style={style} testID={`item-${item.id}`}>
      {body}
      {buttons.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: t.space[2] }}>
          {buttons.map((b) => (
            <View key={b.result} style={{ flex: 1 }}>
              <Button
                label={b.label}
                variant={b.variant}
                icon={b.result === 'found' ? 'check' : b.result === 'missing' ? 'x' : 'rotate-ccw'}
                onPress={() => onMark(item, b.result)}
                accessibilityHint={`Marks ${label} ${b.result === 'pending' ? 'not counted' : b.result}`}
                testID={`item-${item.id}-${b.result}`}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
});

// ---- the unexpected sheet -------------------------------------------------------------------------

function UnexpectedSheet({
  item,
  stocktake,
  permissions,
  decided,
  onDecide,
  onOpenAsset,
  onClose,
}: {
  item: StocktakeItem;
  stocktake: Stocktake;
  permissions: readonly string[];
  decided: Decided | null;
  onDecide: (action: Decision) => void;
  onOpenAsset?: (() => void) | undefined;
  onClose: () => void;
}) {
  const t = useTheme();
  const offered = decisionsFor(item.unexpected_reason);
  const moving = offered.includes('move') && canMove(permissions, stocktake);
  const checkIn = checkInState(permissions, stocktake);
  const out = item.unexpected_reason === 'checked_out' ? item.checked_out : null;
  const chosen = decided && offered.includes(decided.action) ? decided.action : null;
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          justifyContent: 'flex-end',
          backgroundColor: alpha(t.colors.scrim, 0.6),
        }}
      >
        <View
          accessibilityViewIsModal
          testID="unexpected-sheet"
          style={{
            backgroundColor: t.colors.sunken,
            borderTopLeftRadius: t.radius.sheet,
            borderTopRightRadius: t.radius.sheet,
            borderTopWidth: 1,
            borderColor: t.colors.border,
            paddingHorizontal: t.space[5],
            paddingTop: 10,
            paddingBottom: t.space[6],
            gap: t.space[3],
          }}
        >
          {/* The sheet's grab handle (decorative). */}
          <View
            style={{
              alignSelf: 'center',
              width: 44,
              height: 5,
              borderRadius: 3,
              backgroundColor: t.colors.borderStrong,
            }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <IconTile
              name={item.unexpected_reason === 'checked_out' ? 'user' : 'help-circle'}
              color={
                item.unexpected_reason === 'checked_out'
                  ? t.colors.violet.text
                  : t.colors.warning.text
              }
            />
            <View style={{ flex: 1 }}>
              <Text variant="title">
                {item.unexpected_reason === 'checked_out' ? 'Checked out' : 'Unexpected'}
              </Text>
            </View>
          </View>
          <Text testID="unexpected-question">{unexpectedQuestion(item)}</Text>
          {out?.overdue ? (
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}
              testID="unexpected-due"
            >
              <Badge label="Overdue" tone="danger" testID="unexpected-overdue" />
              {out.due_on ? <Text muted>{`Was due ${out.due_on}`}</Text> : null}
            </View>
          ) : out?.due_on ? (
            <Text muted testID="unexpected-due">{`Due ${out.due_on}`}</Text>
          ) : null}
          {item.asset_name ? <Text muted>{item.asset_name}</Text> : null}
          {chosen ? (
            <Text muted variant="caption">{`Chosen: ${DECISION_WORDS[chosen]}`}</Text>
          ) : item.flagged ? (
            <Text muted variant="caption">
              Flagged for review
            </Text>
          ) : null}
          {offered.includes('check_in') ? (
            <>
              <Button
                label="Check in here"
                onPress={() => onDecide('check_in')}
                disabled={!checkIn.enabled}
                accessibilityHint={
                  checkIn.reason ??
                  `Checks it in at ${stocktake.location_name ?? 'this place'} when the stocktake is submitted`
                }
                testID="unexpected-checkin"
              />
              {checkIn.reason ? (
                <Text muted variant="caption" testID="unexpected-checkin-reason">
                  {checkIn.reason}
                </Text>
              ) : null}
            </>
          ) : null}
          {moving ? (
            <Button
              label={`Move to ${stocktake.location_name ?? 'this place'}`}
              onPress={() => onDecide('move')}
              accessibilityHint="Moves it here when the stocktake is submitted"
              testID="unexpected-move"
            />
          ) : null}
          <Button
            label="Ignore"
            variant="secondary"
            onPress={() => onDecide('ignore')}
            accessibilityHint="It stays registered where it is"
            testID="unexpected-ignore"
          />
          <Button
            label="Flag for review"
            variant="secondary"
            icon="flag"
            onPress={() => onDecide('flag')}
            accessibilityHint="Flags it at once; someone decides on the web"
            testID="unexpected-flag"
          />
          {onOpenAsset ? (
            <Button
              label="Open the asset"
              variant="ghost"
              onPress={onOpenAsset}
              testID="unexpected-open"
            />
          ) : null}
          <Button
            label="Decide later"
            variant="ghost"
            onPress={onClose}
            testID="unexpected-close"
          />
        </View>
      </View>
    </Modal>
  );
}

// ---- finish -----------------------------------------------------------------------------------------

function FinishView({
  api,
  stocktake,
  counts,
  decisions,
  permissions,
  outbox,
  waiting,
  phase,
  setPhase,
  onCounts,
  onForget,
  onDone,
  header,
}: {
  api: TypedClient | null;
  stocktake: Stocktake;
  counts: StocktakeCounts;
  decisions: Record<string, Decided>;
  permissions: readonly string[];
  outbox: OutboxValue;
  waiting: number;
  phase: Phase;
  setPhase: (p: Phase) => void;
  onCounts: (c: StocktakeCounts) => void;
  onForget: () => Promise<void>;
  onDone: () => void;
  header: ReactNode;
}) {
  const [lost, setLost] = useState<'keep' | 'lost'>('keep');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [result, setResult] = useState<
    { kind: 'done'; data: CompleteResult } | { kind: 'queued'; what: 'complete' | 'cancel' } | null
  >(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const live = useRef(true);
  const open = isOpen(stocktake);
  const t = useTheme();

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // The server's counts at this moment (other phones may have counted meanwhile).
  useEffect(() => {
    if (!api || phase !== 'finish') return;
    void getVariance(api, stocktake.id)
      .then((v) => live.current && onCounts(v.counts))
      .catch(() => undefined);
  }, [api, phase, stocktake.id, onCounts]);

  // Choices remembered without the item's reason (by an older app): read the reasons, so Submit never
  // sends a Move the server refuses (a checked-out or in-place item, ED-54).
  const [reasons, setReasons] = useState<Record<string, UnexpectedReason | null>>({});
  const unknownReasons = Object.values(decisions).some(
    (d) => d.reason === undefined && d.action === 'move',
  );
  useEffect(() => {
    if (!api || !unknownReasons || !isOpen(stocktake)) return;
    void (async () => {
      const got: Record<string, UnexpectedReason | null> = {};
      let cursor: string | null = null;
      for (let i = 0; i < 50; i++) {
        const page = await listItems(api, stocktake.id, 'unexpected', cursor, 200);
        for (const it of page.items) got[it.id] = it.unexpected_reason ?? null;
        cursor = page.next;
        if (!cursor) break;
      }
      if (live.current) setReasons(got);
    })().catch(() => undefined);
  }, [api, unknownReasons, stocktake]);

  const missing = missingAtFinish(counts);
  const decided = useMemo(() => decisionCounts(decisions), [decisions]);
  const mayChange = canChangeAssets(permissions);
  const undecided = Math.max(
    0,
    counts.unexpected - decided.move - decided.check_in - decided.ignore - decided.flag,
  );
  const flagged = Math.max(counts.flagged, decided.flag);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await outbox.submit(
        completeDraft({
          stocktakeId: stocktake.id,
          stocktakeName: stocktake.name,
          body: completeBody(
            { markLost: lost === 'lost', decisions, note },
            permissions,
            stocktake,
            reasons,
          ),
          key: Crypto.randomUUID(),
        }),
      );
      if (outcome.status === 'refused') {
        if (live.current) setError(explainStocktakeFailure(outcome.error));
        return;
      }
      await onForget();
      if (!live.current) return;
      if (outcome.status === 'done' && isOtherDone(outcome.done)) {
        const data = outcome.done.data as CompleteResult;
        onCounts(data.stocktake.counts);
        setResult({ kind: 'done', data });
      } else setResult({ kind: 'queued', what: 'complete' });
      setPhase('done');
    } catch (err) {
      if (live.current) setError(explainStocktakeFailure(err));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await outbox.submit(
        cancelDraft({
          stocktakeId: stocktake.id,
          stocktakeName: stocktake.name,
          key: Crypto.randomUUID(),
        }),
      );
      if (outcome.status === 'refused') {
        if (live.current) setError(explainStocktakeFailure(outcome.error));
        return;
      }
      await onForget();
      if (!live.current) return;
      if (outcome.status === 'queued') {
        setResult({ kind: 'queued', what: 'cancel' });
        setPhase('done');
      } else onDone();
    } catch (err) {
      if (live.current) setError(explainStocktakeFailure(err));
    } finally {
      if (live.current) setBusy(false);
      setConfirmCancel(false);
    }
  };

  if (phase === 'done' && result) {
    return (
      <Screen testID="stocktake-done">
        <Text variant="heading">{stocktake.name}</Text>
        {result.kind === 'done' ? (
          <>
            <Banner tone="success" title="Submitted" testID="stocktake-done-text">
              {completedText(result.data)}
            </Banner>
            {result.data.failures.length > 0 ? (
              <Card>
                <Text variant="title">Not applied</Text>
                {result.data.failures.map((f) => (
                  <Text key={f.item_id} muted>
                    {f.detail}
                  </Text>
                ))}
                <Text muted variant="caption">
                  The web app's stocktake lists them; they can be fixed there.
                </Text>
              </Card>
            ) : null}
          </>
        ) : (
          <Banner tone="warning" title="Saved on this phone" testID="stocktake-done-text">
            {result.what === 'complete'
              ? 'No connection: the stocktake is completed when the connection is back, after the scans waiting before it. Nothing is applied twice.'
              : 'No connection: the stocktake is cancelled when the connection is back. Nothing is applied twice.'}
          </Banner>
        )}
        <Button label="Done" onPress={onDone} testID="stocktake-done-button" />
      </Screen>
    );
  }

  const line = (label: string, value: number, testID: string) => (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: t.space[2],
        minHeight: 36,
        borderBottomColor: t.colors.border,
        borderBottomWidth: 1,
      }}
      testID={testID}
    >
      <Text muted>{label}</Text>
      <Text style={t.font.bold}>{String(value)}</Text>
    </View>
  );

  return (
    <Screen testID="stocktake-finish-screen">
      {header}
      <Card style={{ gap: t.space[1] }}>
        <Text variant="title">{open ? 'Before you submit' : 'Summary'}</Text>
        <View style={{ paddingVertical: t.space[1] }}>
          <ProgressBar percent={progressOf(counts)} />
        </View>
        {line('Found', counts.found, 'finish-found')}
        {line('Missing', counts.missing, 'finish-missing')}
        {counts.pending > 0 ? line('Not counted yet', counts.pending, 'finish-pending') : null}
        {line('Unexpected', counts.unexpected, 'finish-unexpected')}
        {counts.checked_out > 0
          ? line('Checked out, found here', counts.checked_out, 'finish-checked-out')
          : null}
        {line('Unknown codes', counts.unknown, 'finish-unknown')}
        {counts.misplaced > 0
          ? line('Found at another place', counts.misplaced, 'finish-misplaced')
          : null}
        {counts.pending > 0 && open ? (
          <Text muted variant="caption">
            Assets not counted yet count as missing when the stocktake is submitted.
          </Text>
        ) : null}
      </Card>

      {open && counts.unexpected > 0 ? (
        <Card>
          <Text variant="title">Unexpected assets</Text>
          <Text testID="finish-decisions">
            {[
              decided.move > 0 ? `${decided.move} to move here` : null,
              decided.check_in > 0 ? `${decided.check_in} to check in here` : null,
              decided.ignore > 0 ? `${decided.ignore} ignored` : null,
              decided.flag > 0 ? `${decided.flag} flagged` : null,
              undecided > 0 ? `${undecided} without a choice (left where they are)` : null,
            ]
              .filter(Boolean)
              .join(', ') || 'None chosen.'}
          </Text>
        </Card>
      ) : null}

      {open && flagged > 0 ? (
        <Banner tone="warning" title="Flagged for review" testID="finish-flagged">
          {`${flagged} ${flagged === 1 ? 'item is' : 'items are'} flagged for review. ${flagged === 1 ? 'It stays' : 'They stay'} flagged after you submit and can be decided on the web; nothing is changed for ${flagged === 1 ? 'it' : 'them'} now.`}
        </Banner>
      ) : null}

      {open && mayChange && missing > 0 ? (
        <Card>
          <Segmented
            label={`The ${missing} missing ${missing === 1 ? 'asset' : 'assets'}`}
            options={[
              { value: 'keep', label: 'Leave as they are' },
              { value: 'lost', label: `Mark the ${missing} missing as lost` },
            ]}
            value={lost}
            onChange={setLost}
            testID="finish-lost"
          />
        </Card>
      ) : null}

      {open && waiting > 0 ? (
        <Banner tone="info" testID="finish-waiting">
          {`${waiting} ${waiting === 1 ? 'scan is' : 'scans are'} still saved on this phone: they are sent before the stocktake is completed.`}
        </Banner>
      ) : null}

      {error ? (
        <Banner tone="danger" title={error.title} testID="finish-error">
          {error.body}
        </Banner>
      ) : null}

      {open ? (
        <>
          <TextField
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={2000}
            testID="finish-note"
          />
          <Button
            label="Submit"
            icon="send"
            onPress={() => void submit()}
            loading={busy}
            accessibilityHint="Completes the stocktake with these choices"
            testID="finish-submit"
          />
          <Button
            label="Keep open"
            variant="secondary"
            onPress={() => setPhase('count')}
            accessibilityHint="Back to counting; the stocktake stays open"
            testID="finish-keep-open"
          />
          {confirmCancel ? (
            <Card style={{ gap: t.space[3], borderColor: alpha(t.colors.danger.text, 0.45) }}>
              <Text>Cancel this stocktake? Its counts are kept but nothing is applied.</Text>
              <Button
                label="Yes, cancel the stocktake"
                variant="danger"
                onPress={() => void cancel()}
                loading={busy}
                testID="finish-cancel-confirm"
              />
              <Button
                label="No"
                variant="ghost"
                onPress={() => setConfirmCancel(false)}
                testID="finish-cancel-no"
              />
            </Card>
          ) : (
            <Button
              label="Cancel the stocktake"
              variant="ghost"
              onPress={() => setConfirmCancel(true)}
              testID="finish-cancel"
            />
          )}
        </>
      ) : (
        <Button label="Back to the list" onPress={onDone} testID="finish-close" />
      )}
    </Screen>
  );
}
