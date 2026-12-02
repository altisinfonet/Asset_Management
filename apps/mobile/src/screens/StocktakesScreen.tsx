import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, View } from 'react-native';
import { NetworkError } from '@/lib/auth-client';
import type { OutboxSnapshot } from '@/lib/outbox';
import { foundLine, scopeLine, type Stocktake, statusLabel } from '@/lib/stocktake';
import { listStocktakes } from '@/lib/stocktake-api';
import { Chip } from '@/ui/controls';
import { Badge, Banner, Card, Screen, Text } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { useTheme } from '@/ui/theme';

/**
 * MOB-06, the list of sessions (M3-STK-02): **In progress** (open and in progress, with their
 * progress) and **Completed** (completed and cancelled, the latest 20), the server's counts within
 * the user's locations; **+ New** starts one. A session opens its counting screen.
 */
export function StocktakesScreen({
  api,
  onBack,
  onOpen,
  onNew,
  outbox,
  onViewQueue,
  reloadSignal = 0,
}: {
  api: TypedClient | null;
  onBack: () => void;
  onOpen: (s: Stocktake) => void;
  onNew: () => void;
  outbox?: { snapshot: OutboxSnapshot; drain: () => Promise<void> };
  onViewQueue?: () => void;
  /** Changes when the screen comes back to the front (read again). */
  reloadSignal?: number;
}) {
  const t = useTheme();
  const [active, setActive] = useState<Stocktake[] | null>(null);
  const [closed, setClosed] = useState<Stocktake[] | null>(null);
  const [failed, setFailed] = useState<null | 'offline' | 'error'>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!api) {
      setFailed('offline');
      return;
    }
    try {
      const [a, c] = await Promise.all([
        listStocktakes(api, 'active'),
        listStocktakes(api, 'closed'),
      ]);
      setActive(a);
      setClosed(c);
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof NetworkError ? 'offline' : 'error');
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, reloadSignal]);

  const starting = outbox?.snapshot.entries.filter((e) => e.kind === 'stocktake-start') ?? [];

  const row = (s: Stocktake) => (
    <Pressable
      key={s.id}
      accessibilityRole="button"
      accessibilityLabel={`${s.name}: ${statusLabel(s)}, ${foundLine(s.counts)}`}
      accessibilityHint="Opens the stocktake"
      onPress={() => onOpen(s)}
      testID={`stocktake-${s.id}`}
      style={({ pressed }) => ({
        minHeight: t.size.touch,
        paddingVertical: t.space[2],
        borderBottomColor: t.colors.border,
        borderBottomWidth: 1,
        opacity: pressed ? 0.7 : 1,
        gap: 2,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <RNText
          style={[t.text.body, { flex: 1, color: t.colors.text, fontWeight: t.weight.medium }]}
        >
          {s.name}
        </RNText>
        <Badge
          label={statusLabel(s)}
          tone={
            s.status === 'completed' ? 'success' : s.status === 'cancelled' ? 'neutral' : 'primary'
          }
          testID={`stocktake-${s.id}-status`}
        />
      </View>
      <RNText style={[t.text.caption, { color: t.colors.muted }]}>
        {[scopeLine(s), foundLine(s.counts)].filter(Boolean).join(' · ')}
      </RNText>
    </Pressable>
  );

  return (
    <Screen
      testID="stocktakes-screen"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load().finally(() => setRefreshing(false));
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          testID="stocktakes-back"
          style={{ minHeight: t.size.touch, minWidth: t.size.touch, justifyContent: 'center' }}
        >
          <RNText
            style={[t.text.body, { color: t.colors.primary.text, fontWeight: t.weight.semibold }]}
          >
            ‹ Back
          </RNText>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text variant="heading">Stocktakes</Text>
        </View>
        <Chip
          label="+ New"
          onPress={onNew}
          accessibilityHint="Starts a new stocktake"
          testID="stocktakes-new"
        />
      </View>

      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}

      {starting.length > 0 ? (
        <Banner tone="info" testID="stocktakes-starting">
          {`${starting.length === 1 ? 'A stocktake starts' : `${starting.length} stocktakes start`} when the connection is back.`}
        </Banner>
      ) : null}

      {failed === 'offline' ? (
        <Banner tone="warning" title="No connection to the server" testID="stocktakes-offline">
          The stocktakes could not be read. Pull down to try again.
        </Banner>
      ) : failed ? (
        <Banner tone="danger" title="Could not load the stocktakes" testID="stocktakes-error">
          Pull down to try again.
        </Banner>
      ) : null}

      {active === null && !failed ? (
        <ActivityIndicator
          accessibilityLabel="Loading the stocktakes"
          color={t.colors.primary.solid}
        />
      ) : null}

      {active ? (
        <Card>
          <Text variant="title">In progress</Text>
          {active.length === 0 ? (
            <Text muted testID="stocktakes-none-active">
              No stocktake is being counted. Start one with + New.
            </Text>
          ) : (
            active.map(row)
          )}
        </Card>
      ) : null}

      {closed && closed.length > 0 ? (
        <Card>
          <Text variant="title">Completed</Text>
          {closed.map(row)}
        </Card>
      ) : null}
    </Screen>
  );
}
