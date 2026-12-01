import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text as RNText, View } from 'react-native';
import {
  type AssetCard,
  cardFromResolve,
  enrichCard,
  formatDay,
  type Handoff,
  stateTone,
} from '@/lib/asset-card';
import { cardActions, problemText, resolveCode, type ScanOutcome } from '@/lib/scan';
import { clock, scanTimings, type ScanTimings } from '@/lib/scan-timings';
import { Badge, Banner, Button, Card, ListItem, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

type Problem = Exclude<ScanOutcome, { kind: 'asset' }>;

/**
 * MOB-03, the asset quick view (M3-SCAN-02): picture, tag, name, status, who has it and until when,
 * then location, model, category and serial, and the actions this user may take on it now. The
 * actions are listed, not active: check-out, check-in and transfer arrive in 0.3.3, repairs in 0.3.4.
 * Nothing on the card changes the asset. Pull down to read it again; Back returns to the scanner.
 */
export function AssetCardScreen({
  api,
  code,
  handoff,
  onBack,
  now = clock,
  timings = scanTimings,
}: {
  api: TypedClient | null;
  /** The label code (or tag) the card is for. */
  code: string;
  /** The scanner's result, when the card was opened by a scan. */
  handoff?: Handoff;
  onBack: () => void;
  now?: () => number;
  timings?: ScanTimings;
}) {
  const t = useTheme();
  const [card, setCard] = useState<AssetCard | null>(() =>
    handoff ? cardFromResolve(handoff.result) : null,
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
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
      const full = await enrichCard(api, base);
      if (live.current) setCard(full);
    },
    [api, code],
  );

  const initial = useRef(card);
  useEffect(() => {
    void load(initial.current);
  }, [load]);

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

  const actions = cardActions(card.allowed);
  const value = (v: string | null | undefined) => (v === undefined ? 'Loading…' : v || '–');

  return (
    <Screen testID="asset-card" refreshing={refreshing} onRefresh={() => void refresh()}>
      {header}

      {problem ? (
        <Banner tone="warning" title={problemText(problem).title}>
          {problemText(problem).body}
        </Banner>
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
        {actions.length === 0 ? (
          <Text muted testID="card-no-actions">
            No actions you can take on this asset now. You can look it up.
          </Text>
        ) : (
          actions.map((a) => (
            <ListItem
              key={a.key}
              title={a.title}
              subtitle={`Coming in ${a.arrives}`}
              testID={`card-action-${a.key}`}
            />
          ))
        )}
      </Card>

      <Button label="Scan next" onPress={onBack} testID="card-scan-next" />
    </Screen>
  );
}
