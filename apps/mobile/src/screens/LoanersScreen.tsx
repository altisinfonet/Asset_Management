import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, View } from 'react-native';
import { useI18n } from '@/i18n';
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
  const i18n = useI18n();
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
      {onBack ? (
        <BackLink label={i18n.t('common.back')} onPress={onBack} testID="loaners-back" />
      ) : null}
      <View style={{ gap: 2 }}>
        <Text variant="heading">{i18n.t('loans.pools.title')}</Text>
        <Text muted variant="caption">
          {i18n.t('loans.pools.subtitle')}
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
        label={i18n.t('loans.pools.bulkReturn')}
        variant="secondary"
        icon="maximize"
        onPress={onBulkReturn}
        accessibilityHint={i18n.t('loans.pools.bulkReturnHint')}
        testID="loaners-bulk-return"
      />

      {failed === 'offline' ? (
        <Banner tone="warning" title={i18n.t('loans.pools.offline.title')} testID="loaners-offline">
          {i18n.t('loans.pools.offline.body')}
        </Banner>
      ) : failed ? (
        <Banner tone="danger" title={i18n.t('loans.pools.error.title')} testID="loaners-error">
          {i18n.t('loans.pools.error.body')}
        </Banner>
      ) : null}

      {pools === null && !failed ? (
        <ActivityIndicator
          accessibilityLabel={i18n.t('loans.pools.loading')}
          color={t.colors.primary.solid}
        />
      ) : null}
      {pools?.length === 0 ? (
        <Card>
          <Text muted testID="loaners-empty">
            {i18n.t('loans.pools.empty')}
          </Text>
        </Card>
      ) : null}

      {pools?.map((pool) => (
        <Pressable
          key={pool.id}
          accessibilityRole="button"
          accessibilityLabel={i18n.t('loans.pools.poolLabel', {
            name: pool.name,
            available: pool.available_count,
            onLoan: pool.checked_out_count,
            overdue: pool.overdue_count,
          })}
          accessibilityHint={i18n.t('loans.pools.poolHint')}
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
                  {i18n.t('loans.pools.devices', { count: pool.member_count })}
                </Text>
              </View>
              <Icon name="chevron-right" size={20} color={t.colors.muted} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around', gap: t.space[2] }}>
              {(
                [
                  [
                    i18n.t('loans.pools.available', { count: pool.available_count }),
                    pool.available_count,
                    t.colors.success.text,
                    'available',
                  ],
                  [
                    i18n.t('loans.pools.onLoan', { count: pool.checked_out_count }),
                    pool.checked_out_count,
                    t.colors.info.text,
                    'on-loan',
                  ],
                  [
                    i18n.t('loans.pools.overdue', { count: pool.overdue_count }),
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
                    {label}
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
              {lendsLine(i18n, pool)}
            </Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

/** "Lends for 7 days, 14 at most; up to 3 per borrower" (the last two parts only when the pool sets them). */
function lendsLine(i18n: ReturnType<typeof useI18n>, pool: LoanerPool): string {
  const key = pool.max_loan_days
    ? pool.max_loans_per_person
      ? 'loans.pools.lendsMaxPer'
      : 'loans.pools.lendsMax'
    : pool.max_loans_per_person
      ? 'loans.pools.lendsPer'
      : 'loans.pools.lends';
  return i18n.t(key, {
    count: pool.effective_default_loan_days,
    max: pool.max_loan_days ?? 0,
    perPerson: pool.max_loans_per_person ?? 0,
  });
}
