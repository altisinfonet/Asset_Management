import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, View } from 'react-native';
import { NetworkError } from '@/lib/auth-client';
import type { LoanerPool } from '@/lib/loans';
import { listPools } from '@/lib/loans-api';
import type { OutboxSnapshot } from '@/lib/outbox';
import { BackLink, Banner, Button, Card, Icon, IconTile, Ring, Screen, Text } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { useTheme } from '@/ui/theme';

/**
 * MOB-07, the loaner pools (M3-FLOW-04): every active pool this user can lend from, with its live
 * Available / On loan / Overdue counts (the server's, within the user's locations). A pool opens its
 * quick check-out; **Bulk check-in** returns devices of any pool by scanning them. Since 0.3.6 a tab
 * (ED-55): each pool is a card with gauges for the three counts; the Back link shows only when the
 * screen was opened on top of another (`onBack`).
 */
export function LoanersScreen({
  api,
  onBack,
  onOpenPool,
  onBulkReturn,
  outbox,
  onViewQueue,
}: {
  api: TypedClient | null;
  onBack?: (() => void) | null;
  onOpenPool: (pool: LoanerPool) => void;
  onBulkReturn: () => void;
  outbox?: { snapshot: OutboxSnapshot; drain: () => Promise<void> };
  onViewQueue?: () => void;
}) {
  const t = useTheme();
  const [pools, setPools] = useState<LoanerPool[] | null>(null);
  const [failed, setFailed] = useState<null | 'offline' | 'error'>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!api) {
      setFailed('offline');
      return;
    }
    try {
      setPools(await listPools(api));
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof NetworkError ? 'offline' : 'error');
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen
      testID="loaners-screen"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load().finally(() => setRefreshing(false));
      }}
    >
      {onBack ? <BackLink label="Back" onPress={onBack} testID="loaners-back" /> : null}
      <View style={{ gap: 2 }}>
        <Text variant="heading">Loaner pools</Text>
        <Text muted variant="caption">
          Quick loans and returns
        </Text>
      </View>

      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}

      <Button
        label="Bulk check-in: scan returns"
        variant="secondary"
        icon="maximize"
        onPress={onBulkReturn}
        accessibilityHint="Scan each device as it comes back"
        testID="loaners-bulk-return"
      />

      {failed === 'offline' ? (
        <Banner tone="warning" title="No connection to the server" testID="loaners-offline">
          The pools could not be read. Pull down to try again. Returns can still be scanned: they
          are saved and sent when the connection is back.
        </Banner>
      ) : failed ? (
        <Banner tone="danger" title="Could not load the pools" testID="loaners-error">
          Pull down to try again.
        </Banner>
      ) : null}

      {pools === null && !failed ? (
        <ActivityIndicator accessibilityLabel="Loading the pools" color={t.colors.primary.solid} />
      ) : null}
      {pools?.length === 0 ? (
        <Card>
          <Text muted testID="loaners-empty">
            There is no active loaner pool you can lend from. Pools are set up in the web app
            (Loaners, Pools).
          </Text>
        </Card>
      ) : null}

      {pools?.map((pool) => (
        <Pressable
          key={pool.id}
          accessibilityRole="button"
          accessibilityLabel={`${pool.name}: ${pool.available_count} available, ${pool.checked_out_count} on loan, ${pool.overdue_count} overdue`}
          accessibilityHint="Opens the quick check-out of this pool"
          onPress={() => onOpenPool(pool)}
          testID={`pool-${pool.id}`}
        >
          <Card style={{ gap: t.space[4], borderRadius: t.radius.hero }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
              <IconTile name="repeat" gradient size={44} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="title" style={{ fontSize: 16, lineHeight: 22 }}>
                  {pool.name}
                </Text>
                <Text muted variant="caption">
                  {`${pool.member_count} ${pool.member_count === 1 ? 'device' : 'devices'}`}
                </Text>
              </View>
              <Icon name="chevron-right" size={20} color={t.colors.muted} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around', gap: t.space[2] }}>
              {(
                [
                  ['Available', pool.available_count, t.colors.success.text, 'available'],
                  ['On loan', pool.checked_out_count, t.colors.info.text, 'on-loan'],
                  [
                    'Overdue',
                    pool.overdue_count,
                    pool.overdue_count > 0 ? t.colors.danger.text : t.colors.neutral.text,
                    'overdue',
                  ],
                ] as const
              ).map(([label, n, color, key]) => (
                <View key={key} style={{ alignItems: 'center', gap: t.space[1] }}>
                  <Ring value={n} max={pool.member_count} color={color} />
                  <RNText
                    testID={`pool-${pool.id}-${key}`}
                    style={[t.text.caption, t.font.semibold, { color: t.colors.text }]}
                  >
                    {`${label} ${n}`}
                  </RNText>
                </View>
              ))}
            </View>
            <Text
              muted
              variant="caption"
              style={{
                borderTopWidth: 1,
                borderTopColor: t.colors.border,
                paddingTop: t.space[3],
              }}
            >
              {`Lends for ${pool.effective_default_loan_days} ${pool.effective_default_loan_days === 1 ? 'day' : 'days'}${pool.max_loan_days ? `, ${pool.max_loan_days} at most` : ''}${pool.max_loans_per_person ? `; up to ${pool.max_loans_per_person} per borrower` : ''}`}
            </Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
