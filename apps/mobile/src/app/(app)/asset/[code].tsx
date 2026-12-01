import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { rememberCard, takeHandoff } from '@/lib/asset-card';
import type { CustodyKind } from '@/lib/custody';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { AssetCardScreen } from '@/screens/AssetCardScreen';

const KINDS: CustodyKind[] = ['checkout', 'checkin', 'transfer'];

/**
 * The asset card of a scanned (or tapped) label: `/asset/<label code>`, optionally `?action=` to open
 * that custody sheet at once (Home's Check out / Check in / Transfer). Read again whenever it comes back
 * to the front (a sheet closed).
 */
export default function AssetCardRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  const { code, action } = useLocalSearchParams<{ code: string; action?: string }>();
  const value = String(code ?? '');
  // The scanner's result, taken once on the first render (a later render reads it again from the API).
  const [handoff] = useState(() => takeHandoff(value));
  const [signal, setSignal] = useState(0);
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) setSignal((n) => n + 1);
      focusedOnce.current = true;
    }, []),
  );
  const autoAction = KINDS.find((k) => k === action);
  return (
    <AssetCardScreen
      key={value}
      api={api}
      code={value}
      {...(handoff ? { handoff } : {})}
      {...(autoAction ? { autoAction } : {})}
      outbox={outbox}
      reloadSignal={signal}
      onViewQueue={() => router.push('/queue')}
      onAction={(kind, card) => {
        rememberCard(value, card);
        router.push({ pathname: '/custody/[code]', params: { code: value, action: kind } });
      }}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/scan'))}
    />
  );
}
