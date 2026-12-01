import type { components, TypedClient } from '@assettracker/api-client';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { can, homeActions, roleLabel } from '@/lib/home';
import type { Me } from '@/lib/session';
import { Banner, Card, ListItem, Screen, Text } from '@/ui/kit';

type Asset = components['schemas']['Asset'];

/**
 * M3-MOB-05: the role-aware home. Who is signed in and where, the actions this role can use (Scan a
 * label opens the scanner since 0.3.2; the other flows arrive in later 0.3.x releases), and the assets
 * changed most recently (a tap opens the asset card).
 */
export function HomeScreen({
  me,
  api,
  onScan,
  onOpenAsset,
}: {
  me: Me | null;
  api: TypedClient | null;
  onScan: () => void;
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
          actions.map((a) => (
            <ListItem
              key={a.key}
              title={a.title}
              subtitle={a.key === 'scan' ? a.subtitle : `${a.subtitle} (coming in ${a.arrives})`}
              trailing={a.key === 'scan' ? 'Open' : null}
              {...(a.key === 'scan' ? { onPress: onScan } : {})}
              testID={`action-${a.key}`}
            />
          ))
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
