import { parseSetupLink, type SetupLink } from '@assettracker/schemas';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Banner, Button, Screen, Text } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/**
 * Scans the setup QR of the web app (M3-MOB-03). Only `assettracker://setup?...` codes count; anything
 * else (an asset label, a website) says so and keeps scanning. Runs in Expo Go (expo-camera).
 */
export function SetupQrScreen({
  onScanned,
  onCancel,
}: {
  onScanned: (link: SetupLink) => void;
  onCancel: () => void;
}) {
  const t = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [wrongCode, setWrongCode] = useState(false);
  const done = useRef(false);

  if (!permission) return <Screen>{null}</Screen>;

  if (!permission.granted) {
    return (
      <Screen testID="qr-permission">
        <Text variant="title">Camera access</Text>
        <Text muted>The camera is needed to scan the setup code. Nothing is recorded.</Text>
        {permission.canAskAgain ? (
          <Button label="Allow camera" onPress={() => void requestPermission()} />
        ) : (
          <>
            <Banner tone="warning">
              Camera access is turned off for this app. Turn it on in the phone&apos;s settings, or
              type the server address instead.
            </Banner>
            <Button label="Open settings" onPress={() => void Linking.openSettings()} />
          </>
        )}
        <Button label="Type the address instead" variant="ghost" onPress={onCancel} />
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }} testID="qr-scanner">
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (done.current) return;
          const link = parseSetupLink(data);
          if (!link) {
            setWrongCode(true);
            return;
          }
          done.current = true;
          onScanned(link);
        }}
      />
      <View style={{ position: 'absolute', left: 16, right: 16, bottom: 48, gap: t.space[3] }}>
        {wrongCode ? (
          <Banner tone="warning">
            That is not a setup code. Scan the code under Settings, Organisation, Connect the mobile
            app.
          </Banner>
        ) : (
          <Banner tone="info">Point the camera at the setup QR in the web app.</Banner>
        )}
        <Button label="Cancel" variant="secondary" onPress={onCancel} testID="qr-cancel" />
      </View>
    </View>
  );
}
