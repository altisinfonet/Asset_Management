import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { appVersionGate } from '@/lib/app-update';
import { ALLOW_HTTP, APP_VERSION } from '@/lib/config';
import { checkServer, SERVER_MESSAGES } from '@/lib/server';
import type { StoredServer } from '@/lib/storage';
import { alpha, Banner, Button, Icon, Screen, Text, TextField } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * MOB-01 (first half), M3-MOB-03: the server address, typed or from the setup QR of the web app
 * (Settings > Organisation > Connect the mobile app). The app checks `/v1/health` and
 * `/v1/capabilities` before it stores anything.
 */
export function ConnectScreen({
  initialUrl,
  initialTenant,
  currentServerUrl,
  onConnected,
  onScanQr,
  fetchFn,
}: {
  initialUrl?: string;
  initialTenant?: string;
  /** The server the app is connected to now, if any: continuing to another one signs out of it. */
  currentServerUrl?: string;
  onConnected: (server: StoredServer) => Promise<void> | void;
  onScanQr: () => void;
  fetchFn?: typeof fetch;
}) {
  const t = useTheme();
  const [url, setUrl] = useState(initialUrl ?? '');
  const [tenant, setTenant] = useState(initialTenant);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialUrl) setUrl(initialUrl);
    setTenant(initialTenant);
  }, [initialUrl, initialTenant]);

  async function connect(value = url) {
    setBusy(true);
    setError(null);
    try {
      const result = await checkServer(value, {
        allowHttp: ALLOW_HTTP,
        appVersion: APP_VERSION,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
      if (!result.ok) {
        setError(
          result.reason === 'app-too-old' && result.minAppVersion
            ? `This server needs version ${result.minAppVersion} or newer of the app; this app is ${APP_VERSION}. Update the app and try again.`
            : SERVER_MESSAGES[result.reason],
        );
        return;
      }
      await onConnected({
        url: result.url,
        ...(tenant ? { tenant } : {}),
        serverVersion: result.capabilities.server_version,
        clientId: result.capabilities.mobile.client_id,
        redirectUri: result.capabilities.mobile.redirect_uris[0]!,
      });
      // The newest release this server knows of (the "A newer version" banner; ED-56).
      appVersionGate.fromCapabilities(result.capabilities);
    } finally {
      setBusy(false);
    }
  }

  // SR-10 (ED-65): an address from a link (`assettracker://connect?server=...`) or a scanned setup QR only
  // fills in the field. Nothing is contacted, stored or signed out until the person reads it and taps
  // Continue: a link from anyone must not silently re-point the app to another server.

  return (
    <Screen testID="connect-screen">
      <View style={{ gap: t.space[2], marginTop: t.space[8], alignItems: 'center' }}>
        <Text
          variant="display"
          style={{ textAlign: 'center', textTransform: 'uppercase', letterSpacing: 0.5 }}
        >
          Asset Tracker
        </Text>
        <Text muted style={{ textAlign: 'center', ...t.font.medium }}>
          Connect to your organisation&apos;s server.
        </Text>
      </View>
      {/* The decorative orb of the design: a mint ring with a box. */}
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{ alignItems: 'center', paddingVertical: t.space[4] }}
      >
        <View
          style={{
            width: 128,
            aspectRatio: 1,
            borderRadius: 64,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 3,
            borderColor: t.colors.primary.solid,
            backgroundColor: alpha(t.colors.primary.solid, 0.12),
            shadowColor: t.colors.primary.solid,
            shadowOpacity: t.scheme === 'dark' ? 0.45 : 0.25,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 0 },
          }}
        >
          <Icon name="box" size={56} color={t.colors.primary.solid} />
        </View>
      </View>
      <TextField
        label="Server address"
        hint={
          ALLOW_HTTP
            ? 'For example https://assets.example.org (development: http://192.168.1.101:3000 also works)'
            : 'For example https://assets.example.org'
        }
        value={url}
        onChangeText={setUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        textContentType="URL"
        returnKeyType="go"
        onSubmitEditing={() => void connect()}
        error={error}
        testID="server-url"
      />
      {tenant ? <Banner tone="info">{`Organisation from the setup code: ${tenant}`}</Banner> : null}
      {initialUrl ? (
        <Banner tone="warning">
          {currentServerUrl && currentServerUrl !== initialUrl
            ? `Check the address before you continue: connecting to it signs you out of ${currentServerUrl}. Connect only to your organisation's server.`
            : "Check the address before you continue. Connect only to your organisation's server."}
        </Banner>
      ) : null}
      <Button label="Continue" onPress={() => void connect()} loading={busy} testID="connect" />
      <Button
        label="Scan setup QR"
        variant="secondary"
        icon="maximize"
        onPress={onScanQr}
        accessibilityHint="Opens the camera to scan the code shown in the web app under Settings, Organisation"
        testID="scan-setup"
      />
      <Text variant="caption" muted style={{ textAlign: 'center', marginTop: 'auto' }}>
        An administrator finds the setup QR in the web app: Settings, Organisation, Connect the
        mobile app.
      </Text>
    </Screen>
  );
}
