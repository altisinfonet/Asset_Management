import type { TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text as RNText, View } from 'react-native';
import { useI18n } from '@/i18n';
import { NetworkError } from '@/lib/auth-client';
import type { OutboxSnapshot } from '@/lib/outbox';
import { foundLine, isOpen, scopeLine, type Stocktake, statusLabel } from '@/lib/stocktake';
import { listStocktakes } from '@/lib/stocktake-api';
import { Chip } from '@/ui/controls';
import {
  BackLink,
  Badge,
  Banner,
  Card,
  Icon,
  IconTile,
  Screen,
  SectionLabel,
  Text,
} from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { useTheme } from '@/ui/theme';
import { ProgressBar } from './StocktakeScreen';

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
  const i18n = useI18n();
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

  const row = (s: Stocktake, i: number, all: Stocktake[]) => (
    <Pressable
      key={s.id}
      accessibilityRole="button"
      accessibilityLabel={i18n.t('stocktakes.list.rowLabel', {
        name: s.name,
        status: statusLabel(s),
        found: foundLine(s.counts),
      })}
      accessibilityHint={i18n.t('stocktakes.list.openHint')}
      onPress={() => onOpen(s)}
      testID={`stocktake-${s.id}`}
      style={({ pressed }) => ({
        minHeight: t.size.touch,
        paddingVertical: t.space[3],
        borderBottomColor: t.colors.border,
        borderBottomWidth: i === all.length - 1 ? 0 : 1,
        opacity: pressed ? 0.7 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
      })}
    >
      <IconTile
        name={isOpen(s) ? 'clipboard' : s.status === 'completed' ? 'check-square' : 'x-square'}
        color={
          isOpen(s)
            ? t.colors.info.text
            : s.status === 'completed'
              ? t.colors.success.text
              : t.colors.muted
        }
      />
      <View style={{ flex: 1, gap: t.space[1] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          <RNText style={[t.text.body, t.font.semibold, { flex: 1, color: t.colors.text }]}>
            {s.name}
          </RNText>
          <Badge
            label={statusLabel(s)}
            tone={
              s.status === 'completed' ? 'success' : s.status === 'cancelled' ? 'neutral' : 'info'
            }
            testID={`stocktake-${s.id}-status`}
          />
        </View>
        <RNText style={[t.text.caption, t.font.regular, { color: t.colors.muted }]}>
          {[scopeLine(s), foundLine(s.counts)].filter(Boolean).join(' · ')}
        </RNText>
        {isOpen(s) ? <ProgressBar percent={s.progress_percent} /> : null}
      </View>
      <Icon name="chevron-right" size={18} color={t.colors.muted} />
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
      <View style={{ gap: t.space[1] }}>
        <BackLink
          label={i18n.t('common.back')}
          accessibilityLabel={i18n.t('common.back')}
          onPress={onBack}
          testID="stocktakes-back"
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          <View style={{ flex: 1 }}>
            <Text variant="heading">{i18n.t('stocktakes.list.title')}</Text>
          </View>
          <Chip
            label={i18n.t('stocktakes.list.new')}
            onPress={onNew}
            accessibilityHint={i18n.t('stocktakes.list.newHint')}
            testID="stocktakes-new"
          />
        </View>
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
          {i18n.t('stocktakes.list.starting', { count: starting.length })}
        </Banner>
      ) : null}

      {failed === 'offline' ? (
        <Banner
          tone="warning"
          title={i18n.t('stocktakes.list.offline.title')}
          testID="stocktakes-offline"
        >
          {i18n.t('stocktakes.list.offline.body')}
        </Banner>
      ) : failed ? (
        <Banner
          tone="danger"
          title={i18n.t('stocktakes.list.error.title')}
          testID="stocktakes-error"
        >
          {i18n.t('stocktakes.list.error.body')}
        </Banner>
      ) : null}

      {active === null && !failed ? (
        <ActivityIndicator
          accessibilityLabel={i18n.t('stocktakes.list.loading')}
          color={t.colors.primary.solid}
        />
      ) : null}

      {active ? (
        <View style={{ gap: t.space[2] }}>
          <SectionLabel>{i18n.t('stocktakes.list.inProgress')}</SectionLabel>
          <Card style={{ paddingVertical: t.space[1], gap: 0 }}>
            {active.length === 0 ? (
              <View style={{ paddingVertical: t.space[3] }}>
                <Text muted testID="stocktakes-none-active">
                  {i18n.t('stocktakes.list.noneActive')}
                </Text>
              </View>
            ) : (
              active.map(row)
            )}
          </Card>
        </View>
      ) : null}

      {closed && closed.length > 0 ? (
        <View style={{ gap: t.space[2] }}>
          <SectionLabel>{i18n.t('stocktakes.list.completed')}</SectionLabel>
          <Card style={{ paddingVertical: t.space[1], gap: 0 }}>{closed.map(row)}</Card>
        </View>
      ) : null}
    </Screen>
  );
}
