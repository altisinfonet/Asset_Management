import { useState } from 'react';
import { type ScanTiming, summarizeTimings } from '@/lib/scan-timings';
import type { Me } from '@/lib/session';
import type { StoredServer } from '@/lib/storage';
import { Banner, Button, Card, ListItem, Screen, Text } from '@/ui/kit';

/**
 * "Me" (navigation map): who, which organisation and server, sign out, change server, and the
 * scan-to-result times of this sign-in (M3-SCAN-01, for the beta comparison).
 */
export function MeScreen({
  me,
  server,
  scanTimings = [],
  onSignOut,
  onChangeServer,
}: {
  me: Me | null;
  server: StoredServer | null;
  scanTimings?: readonly ScanTiming[];
  onSignOut: () => Promise<void>;
  onChangeServer: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Screen testID="me-screen">
      <Text variant="heading">Me</Text>
      <Card>
        <ListItem title={me?.user.display_name ?? 'Signed in'} subtitle={me?.user.email ?? null} />
        <ListItem title="Organisation" subtitle={me?.tenant.name ?? null} />
        <ListItem
          title="Server"
          subtitle={
            server
              ? `${server.url}${server.serverVersion ? ` (v${server.serverVersion})` : ''}`
              : null
          }
        />
        <ListItem
          title="Two-step sign-in"
          subtitle={me?.user.mfa_enabled ? 'On' : 'Off (turn it on in the web app)'}
        />
        <ListItem
          title="Scan timings"
          subtitle={summarizeTimings(scanTimings) ?? 'No scans yet'}
          testID="scan-timings"
        />
      </Card>
      <Banner tone="info">
        This phone is listed under Security in the web app, where it can also be signed out.
      </Banner>
      <Button
        label="Sign out"
        variant="secondary"
        loading={busy}
        onPress={() => {
          setBusy(true);
          void onSignOut().finally(() => setBusy(false));
        }}
        testID="sign-out"
      />
      <Button
        label="Use another server"
        variant="ghost"
        onPress={() => void onChangeServer()}
        accessibilityHint="Signs out and goes back to the server address"
        testID="change-server"
      />
    </Screen>
  );
}
