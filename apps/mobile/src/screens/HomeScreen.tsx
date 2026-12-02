import type { components, TypedClient } from '@assettracker/api-client';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { CustodyKind } from '@/lib/custody';
import { ACTIVE_ACTIONS, can, homeActions, roleLabel } from '@/lib/home';
import type { OutboxSnapshot } from '@/lib/outbox';
import type { Me } from '@/lib/session';
import { Banner, Button, Card, ListItem, Screen, Text } from '@/ui/kit';
import { OutboxBanner } from '@/ui/OutboxBanner';

type Asset = components['schemas']['Asset'];

/**
 * M3-MOB-05: the role-aware home. Who is signed in and where, the retry queue's banner (MOB-10), the
 * actions this role can use (Scan a label since 0.3.2; Check out, Check in and Transfer since 0.3.3
 * open the scanner, then the card's sheet; Loaner pool opens the pools and Repairs the scanner, then
 * the card's repair sheet, since 0.3.4; Stocktake opens the stocktakes since 0.3.5, and a stocktake left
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
  const [recent, setRecent] = useState<Asset[] | null>(null);
  const [recentError, setRecentError] = useState(false);
  const permissions = me?.permissions ?? [];
  const canRead = can(permissions, 'asset:read');

  useEffect(() => {
    if (!api || !canRead) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await api.GET('/v1/assets', {
          params: { query: { limit: 5, sort: ['-updated_at'] } },
        });
        if (!cancelled) setRecent(data?.data ?? []);
      } catch {
        if (!cancelled) setRecentError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, canRead]);

  if (!me) {
    return (
      <Screen testID="home-screen">
        <Banner tone="warning" title="Offline">
          Could not reach the server. Your sign-in is kept; pull down or reopen the app to try
          again.
        </Banner>
      </Screen>
    );
  }

  const actions = homeActions(permissions);
  const scope = me.location_scope?.locations.map((l) => l.path).join(', ');

  return (
    <Screen testID="home-screen">
      <View style={{ gap: 2, marginTop: 8 }}>
        <Text variant="heading">{`Hello, ${me.user.display_name}`}</Text>
        <Text muted>{`${me.tenant.name} · ${roleLabel(permissions)}`}</Text>
        {scope ? <Text muted variant="caption">{`Scoped to: ${scope}`}</Text> : null}
      </View>

      {outbox ? (
        <OutboxBanner
          snapshot={outbox.snapshot}
          onRetry={() => void outbox.drain()}
          onView={() => onViewQueue?.()}
        />
      ) : null}

      {onResumeStocktake ? (
        <Card>
          <Text variant="title">Stocktake in progress</Text>
          <Text muted>You were counting a stocktake on this phone.</Text>
          <Button
            label="Continue the stocktake"
            onPress={onResumeStocktake}
            testID="home-resume-stocktake"
          />
        </Card>
      ) : null}

      {me.mfa_enrolment_required ? (
        <Banner tone="warning" title="Two-step sign-in required">
          Your organisation requires two-step sign-in. Turn it on in the web app (Account,
          Security), then sign in again here.
        </Banner>
      ) : null}

      <Card>
        <Text variant="title">What you can do</Text>
        {actions.length === 0 ? (
          <Text muted>Your role has no field actions. Ask an administrator if you need them.</Text>
        ) : (
          actions.map((a) => {
            const active = ACTIVE_ACTIONS.includes(a.key);
            const press =
              a.key === 'scan'
                ? onScan
                : a.key === 'loaners'
                  ? onLoaners
                  : a.key === 'stocktake'
                    ? onStocktake
                    : a.key === 'repairs'
                      ? onStart
                        ? () => onStart('repair')
                        : undefined
                      : active && onStart
                        ? () => onStart(a.key as CustodyKind)
                        : undefined;
            return (
              <ListItem
                key={a.key}
                title={a.title}
                subtitle={active ? a.subtitle : `${a.subtitle} (coming in ${a.arrives})`}
                trailing={press ? 'Open' : null}
                {...(press
                  ? {
                      onPress: press,
                      accessibilityHint:
                        a.key === 'scan'
                          ? 'Opens the scanner'
                          : a.key === 'loaners'
                            ? 'Opens the loaner pools'
                            : a.key === 'stocktake'
                              ? 'Opens the stocktakes'
                              : 'Opens the scanner; scan the asset next',
                    }
                  : {})}
                testID={`action-${a.key}`}
              />
            );
          })
        )}
      </Card>

      {canRead ? (
        <Card>
          <Text variant="title">Recently changed</Text>
          {recentError ? <Text muted>Could not load the assets.</Text> : null}
          {recent === null && !recentError ? <Text muted>Loading…</Text> : null}
          {recent?.length === 0 ? <Text muted>No assets yet.</Text> : null}
          {recent?.map((a) => (
            <ListItem
              key={a.id}
              title={a.name ?? a.asset_tag}
              subtitle={a.asset_tag}
              {...(onOpenAsset && a.label_code
                ? {
                    onPress: () => onOpenAsset(a.label_code!),
                    trailing: 'Open',
                    accessibilityHint: 'Opens the asset card',
                  }
                : {})}
              testID={`recent-${a.asset_tag}`}
            />
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
