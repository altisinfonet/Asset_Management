import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { takeHandoff } from '@/lib/asset-card';
import { useSession } from '@/lib/session';
import { AssetCardScreen } from '@/screens/AssetCardScreen';

/** The asset card of a scanned (or tapped) label: `/asset/<label code>`. */
export default function AssetCardRoute() {
  const { api } = useSession();
  const { code } = useLocalSearchParams<{ code: string }>();
  const value = String(code ?? '');
  // The scanner's result, taken once on the first render (a later render reads it again from the API).
  const [handoff] = useState(() => takeHandoff(value));
  return (
    <AssetCardScreen
      key={value}
      api={api}
      code={value}
      {...(handoff ? { handoff } : {})}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/scan'))}
    />
  );
}
