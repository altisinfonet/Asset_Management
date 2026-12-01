import { Banner, Screen, Text } from '@/ui/kit';

/** MOB-02 placeholder: label scanning arrives in 0.3.2 (M3-SCAN-01). */
export function ScanPlaceholderScreen() {
  return (
    <Screen testID="scan-screen">
      <Text variant="heading">Scan</Text>
      <Banner tone="info" title="Coming in 0.3.2">
        Scanning asset labels (QR, Code128 and DataMatrix) arrives in the next release. The camera
        already works: the setup QR on the first screen is read with it.
      </Banner>
    </Screen>
  );
}
