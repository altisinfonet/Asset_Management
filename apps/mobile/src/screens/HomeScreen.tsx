import type { components, TypedClient } from '@assettracker/api-client';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text as RNText, View } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { useI18n } from '@/i18n';
import { stateTone } from '@/lib/asset-card';
import type { CustodyKind } from '@/lib/custody';
import { ACTIVE_ACTIONS, can, type HomeAction, homeActions, roleLabel } from '@/lib/home';
import {
  formatCount,
  initialSummary,
  loadSummary,
  type SummaryState,
  trendPath,
} from '@/lib/home-summary';
import type { OutboxSnapshot } from '@/lib/outbox';
import type { Me } from '@/lib/session';
import {
  alpha,
  Avatar,
  Banner,
  Button,
  Card,
  HeroCard,
  Icon,
  type IconName,
  IconTile,
  ListItem,
  Screen,
  Text,
} from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { type Theme, useTheme } from '@/ui/theme';
import { UpdateAvailableBanner } from '@/ui/UpdateGate';

type Asset = components['schemas']['Asset'];

/**
 * M3-MOB-05: the role-aware home, redesigned in 0.3.6 (ED-55). Who is signed in and where, a button to
 * the retry queue with the number waiting, the queue's banner (MOB-10), the assets in the person's scope
 * on a highlight card with the 12-week trend line and the Available / On loan / Overdue / Not deployable
 * counts (`GET /v1/assets/summary`; the last answer when offline, dashes before the first), the actions
 * this role can use as tiles (Scan a label since 0.3.2; Check out, Check in and Transfer since 0.3.3
 * open the scanner, then the card's sheet; Loaner pool opens the pools and Repairs the scanner, then the
 * card's repair sheet, since 0.3.4; Stocktake opens the stocktakes since 0.3.5, and a stocktake left
 * open on this phone offers **Continue**), and the assets changed most recently (a tap opens the card).
 */
export function HomeScreen({
  me,
  api,
  onScan,
  onStart,
  onLoaners,
  onStocktake,
  onResumeStocktake,
  onOpenAsset,
  outbox,
  onViewQueue,
}: {
  me: Me | null;
  api: TypedClient | null;
  onScan: () => void;
  /** Check out / Check in / Transfer / Repairs: the scanner, then that action's sheet. */
  onStart?: (kind: CustodyKind | 'repair') => void;
  /** Loaner pool: the pools and their quick flows. */
  onLoaners?: () => void;
  /** Stocktake: the sessions (MOB-06). */
  onStocktake?: () => void;
  /** A stocktake is open on this phone: back into it. */
  onResumeStocktake?: (() => void) | null;
  outbox?: { snapshot: OutboxSnapshot; drain: () => Promise<void> };
  onViewQueue?: () => void;
  /** Opens the asset card of a recent asset (by its label code). */
  onOpenAsset?: (code: string) => void;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [recent, setRecent] = useState<Asset[] | null>(null);
  const [recentError, setRecentError] = useState(false);
  const permissions = me?.permissions ?? [];
  const canRead = can(permissions, 'asset:read');
  const summaryKey = me ? `${me.tenant.id}:${me.user.email}` : '';
  const [summary, setSummary] = useState<SummaryState>(() => initialSummary(summaryKey));
  const [refreshing, setRefreshing] = useState(false);

  const loadRecent = useCallback(async () => {
    if (!api || !canRead) return;
    try {
      const { data } = await api.GET('/v1/assets', {
        params: { query: { limit: 5, sort: ['-updated_at'] } },
      });
      setRecent(data?.data ?? []);
      setRecentError(false);
    } catch {
      setRecentError(true);
    }
  }, [api, canRead]);

  const refreshSummary = useCallback(async () => {
    if (!canRead || !summaryKey) return;
    if (!api) {
      // Offline at the start: the kept answer, or dashes.
      setSummary((shown) => (shown.kind === 'loading' ? { kind: 'unavailable' } : shown));
      return;
    }
    setSummary(await loadSummary(api, summaryKey));
  }, [api, canRead, summaryKey]);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  useEffect(() => {
    void refreshSummary();
  }, [refreshSummary]);

  if (!me) {
    return (
      <Screen testID="home-screen">
        <Banner tone="warning" title={i18n.t('home.offline.title')}>
          {i18n.t('home.offline.body')}
        </Banner>
      </Screen>
    );
  }

  const actions = homeActions(permissions);
  const scope = me.location_scope?.locations.map((l) => l.path).join(', ');
  const waiting = outbox?.snapshot.entries.length ?? 0;

  const press = (a: HomeAction): (() => void) | undefined => {
    const active = ACTIVE_ACTIONS.includes(a.key);
    if (a.key === 'scan') return onScan;
    if (a.key === 'loaners') return onLoaners;
    if (a.key === 'stocktake') return onStocktake;
    if (a.key === 'repairs') return onStart ? () => onStart('repair') : undefined;
    return active && onStart ? () => onStart(a.key as CustodyKind) : undefined;
  };

  return (
    <Screen
      testID="home-screen"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void Promise.all([loadRecent(), refreshSummary()]).finally(() => setRefreshing(false));
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], marginTop: 4 }}>
        <Avatar name={me.user.display_name} size={46} ring />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title" style={{ fontSize: 18, lineHeight: 24 }}>
            {i18n.t('home.greeting', { name: me.user.display_name })}
          </Text>
          <Text muted variant="caption">
            {i18n.t('home.identity', {
              organisation: me.tenant.name,
              role: roleLabel(permissions),
            })}
          </Text>
        </View>
        {onViewQueue ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              waiting > 0 ? i18n.t('queue.waiting', { count: waiting }) : i18n.t('home.queue.none')
            }
            accessibilityHint={i18n.t('home.queue.hint')}
            onPress={onViewQueue}
            testID="home-queue"
            style={({ pressed }) => ({
              minWidth: t.size.touch,
              minHeight: t.size.touch,
              borderRadius: t.radius.tile,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: t.colors.surface,
              borderWidth: 1,
              borderColor: t.colors.border,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Icon name="upload-cloud" size={20} color={t.colors.text} />
            {waiting > 0 ? (
              <View
                style={{
                  position: 'absolute',
                  top: -6,
                  right: -6,
                  minWidth: 20,
                  paddingHorizontal: 5,
                  borderRadius: 10,
                  alignItems: 'center',
                  backgroundColor: t.colors.warning.solid,
                  borderWidth: 2,
                  borderColor: t.colors.bg,
                }}
              >
                <RNText style={[t.font.bold, { color: t.colors.warning.on, fontSize: 11 }]}>
                  {String(waiting)}
                </RNText>
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </View>

      <UpdateAvailableBanner />

      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}

      {canRead ? <Totals t={t} state={summary} scope={scope} /> : null}
      {!canRead && scope ? (
        <Text muted variant="caption">
          {i18n.t('home.scopedTo', { scope })}
        </Text>
      ) : null}

      {onResumeStocktake ? (
        <Card>
          <Text variant="title">{i18n.t('home.stocktake.title')}</Text>
          <Text muted>{i18n.t('home.stocktake.body')}</Text>
          <Button
            label={i18n.t('home.stocktake.resume')}
            icon="play"
            onPress={onResumeStocktake}
            testID="home-resume-stocktake"
          />
        </Card>
      ) : null}

      {me.mfa_enrolment_required ? (
        <Banner tone="warning" title={i18n.t('home.mfa.title')}>
          {i18n.t('home.mfa.body')}
        </Banner>
      ) : null}

      <View style={{ gap: t.space[3] }}>
        <Text variant="title" style={{ fontSize: 16, lineHeight: 22 }}>
          {i18n.t('home.actions.title')}
        </Text>
        {actions.length === 0 ? (
          <Text muted>{i18n.t('home.actions.none')}</Text>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: t.space[4] }}>
            {actions.map((a) => {
              const active = ACTIVE_ACTIONS.includes(a.key);
              const onPress = press(a);
              const look = ACTION_LOOK[a.key];
              const subtitle = active
                ? a.subtitle
                : i18n.t('home.actions.comingIn', { subtitle: a.subtitle, arrives: a.arrives });
              return (
                <Pressable
                  key={a.key}
                  accessibilityRole="button"
                  accessibilityLabel={i18n.t('home.actions.label', { title: a.title, subtitle })}
                  accessibilityHint={onPress ? i18n.t(`home.actions.${a.key}.hint`) : undefined}
                  accessibilityState={{ disabled: !onPress }}
                  disabled={!onPress}
                  onPress={onPress}
                  testID={`action-${a.key}`}
                  style={({ pressed }) => ({
                    width: '25%',
                    minHeight: t.size.touch,
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 2,
                    opacity: !onPress ? 0.55 : pressed ? 0.75 : 1,
                  })}
                >
                  <IconTile
                    name={look.icon}
                    color={look.color(t)}
                    size={52}
                    gradient={a.key === 'scan'}
                  />
                  <RNText
                    style={[
                      t.font.medium,
                      { color: t.colors.text, fontSize: 12, lineHeight: 16, textAlign: 'center' },
                    ]}
                  >
                    {a.title}
                  </RNText>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {canRead ? (
        <View style={{ gap: t.space[1] }}>
          <Text variant="title" style={{ fontSize: 16, lineHeight: 22 }}>
            {i18n.t('home.recent.title')}
          </Text>
          {recentError ? <Text muted>{i18n.t('home.recent.error')}</Text> : null}
          {recent === null && !recentError ? (
            <Text muted>{i18n.t('home.recent.loading')}</Text>
          ) : null}
          {recent?.length === 0 ? <Text muted>{i18n.t('home.recent.empty')}</Text> : null}
          {recent?.map((a, i) => {
            const tone = a.status ? stateTone(a.status.state_type) : 'neutral';
            const overdue = a.current_assignment?.overdue;
            return (
              <ListItem
                key={a.id}
                title={a.name ?? a.asset_tag}
                subtitle={a.asset_tag}
                mono
                icon="box"
                iconColor={t.colors[overdue ? 'danger' : tone].text}
                badge={
                  overdue
                    ? { label: i18n.t('home.recent.overdue'), tone: 'danger' }
                    : a.status
                      ? { label: a.status.name, tone }
                      : null
                }
                last={i === (recent?.length ?? 0) - 1}
                {...(onOpenAsset && a.label_code
                  ? {
                      onPress: () => onOpenAsset(a.label_code!),
                      accessibilityHint: i18n.t('home.recent.opensCard'),
                    }
                  : {})}
                testID={`recent-${a.asset_tag}`}
              />
            );
          })}
        </View>
      ) : null}
    </Screen>
  );
}

const ACTION_LOOK: Record<HomeAction['key'], { icon: IconName; color: (t: Theme) => string }> = {
  scan: { icon: 'maximize', color: (t) => t.colors.brand.on },
  checkout: { icon: 'log-out', color: (t) => t.colors.violet.text },
  checkin: { icon: 'log-in', color: (t) => t.colors.success.text },
  transfer: { icon: 'shuffle', color: (t) => t.colors.info.text },
  loaners: { icon: 'repeat', color: (t) => t.colors.primary.text },
  repairs: { icon: 'tool', color: (t) => t.colors.warning.text },
  stocktake: { icon: 'clipboard', color: (t) => t.colors.text },
};

/** The highlight card with the total and its trend, and the four count tiles. */
function Totals({ t, state, scope }: { t: Theme; state: SummaryState; scope: string | undefined }) {
  const i18n = useI18n();
  const s = state.kind === 'fresh' || state.kind === 'stale' ? state.summary : null;
  const n = (v: number | undefined) => (v === undefined ? '–' : formatCount(v));
  const totals = s?.trend.points.map((p) => p.total) ?? [];
  const W = 300;
  const H = 44;
  const kpis: Array<[string, number | undefined, string, string]> = [
    [i18n.t('home.totals.available'), s?.available, t.colors.success.text, 'available'],
    [i18n.t('home.totals.onLoan'), s?.on_loan, t.colors.info.text, 'on-loan'],
    [i18n.t('home.totals.overdue'), s?.overdue, t.colors.danger.text, 'overdue'],
    [i18n.t('home.totals.notDeployable'), s?.in_repair, t.colors.warning.text, 'in-repair'],
  ];
  return (
    <>
      <HeroCard testID="home-total">
        <RNText style={[t.text.caption, t.font.medium, { color: t.colors.brand.onMuted }]}>
          {i18n.t('home.totals.title')}
        </RNText>
        <RNText
          accessibilityLabel={
            s
              ? i18n.t('home.totals.total', { count: s.total, total: formatCount(s.total) })
              : i18n.t('home.totals.unknown')
          }
          style={[
            t.font.bold,
            { color: t.colors.brand.on, fontSize: 34, lineHeight: 42, letterSpacing: -0.5 },
          ]}
          testID="home-total-count"
        >
          {n(s?.total)}
        </RNText>
        {scope ? (
          <RNText style={[t.text.caption, t.font.regular, { color: t.colors.brand.onMuted }]}>
            {i18n.t('home.scopedTo', { scope })}
          </RNText>
        ) : null}
        {state.kind === 'stale' ? (
          <RNText
            style={[t.text.caption, t.font.medium, { color: t.colors.brand.onMuted }]}
            testID="home-total-stale"
          >
            {i18n.t('home.totals.stale')}
          </RNText>
        ) : null}
        {state.kind === 'unavailable' ? (
          <RNText
            style={[t.text.caption, t.font.medium, { color: t.colors.brand.onMuted }]}
            testID="home-total-unavailable"
          >
            {i18n.t('home.totals.unavailable')}
          </RNText>
        ) : null}
        {totals.length > 1 ? (
          <View
            accessible
            accessibilityLabel={i18n.t('home.totals.trend', {
              from: formatCount(totals[0]!),
              to: formatCount(totals[totals.length - 1]!),
            })}
            style={{ marginTop: t.space[2] }}
            testID="home-trend"
          >
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
              <Polyline
                points={trendPath(totals, W, H)}
                fill="none"
                stroke={alpha(t.colors.brand.on, 0.9)}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </Svg>
          </View>
        ) : null}
      </HeroCard>
      <View
        accessibilityLabel={i18n.t('home.totals.summary')}
        style={{ flexDirection: 'row', gap: t.space[2] }}
      >
        {kpis.map(([label, value, color, key]) => (
          <View
            key={key}
            accessible
            accessibilityLabel={i18n.t('home.totals.count', {
              label,
              value: value === undefined ? i18n.t('home.totals.notKnown') : formatCount(value),
            })}
            testID={`home-count-${key}`}
            style={{
              flex: 1,
              gap: 2,
              paddingHorizontal: 10,
              paddingVertical: 10,
              borderRadius: t.radius.tile,
              backgroundColor: t.colors.surface,
              borderWidth: 1,
              borderColor: t.colors.border,
            }}
          >
            <RNText style={[t.font.bold, { color, fontSize: 20, lineHeight: 26 }]}>
              {n(value)}
            </RNText>
            <RNText
              style={[t.font.medium, { color: t.colors.muted, fontSize: 11, lineHeight: 14 }]}
            >
              {label}
            </RNText>
          </View>
        ))}
      </View>
    </>
  );
}
