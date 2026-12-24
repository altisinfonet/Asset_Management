import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { rememberCard, takeHandoff } from '@/lib/asset-card';
import type { CustodyKind } from '@/lib/custody';
import { can } from '@/lib/home';
import { useOutbox } from '@/lib/outbox-context';
import { useSession } from '@/lib/session';
import { AssetCardScreen } from '@/screens/AssetCardScreen';

const KINDS: Array<CustodyKind | 'repair'> = ['checkout', 'checkin', 'transfer', 'repair'];

/**
 * The asset card of a scanned (or tapped) label: `/asset/<label code>`, optionally `?action=` to open
 * that sheet at once (Home's Check out / Check in / Transfer / Repairs). Read again whenever it comes
 * back to the front (a sheet closed).
 */
export default function AssetCardRoute() {
  const { api, me } = useSession();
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
  const permissions = me?.permissions ?? [];
  return (
    <AssetCardScreen
      key={value}
      api={api}
      code={value}
      {...(handoff ? { handoff } : {})}
      {...(autoAction ? { autoAction } : {})}
      outbox={outbox}
      reloadSignal={signal}
      canReadRepairs={can(permissions, 'repair:read')}
      canManageRepairs={can(permissions, 'repair:manage')}
      canReadLicenses={can(permissions, 'license:read')}
      canManageLicenses={can(permissions, 'license:manage')}
      onOpenPerson={(id, name) => router.push({ pathname: '/person/[id]', params: { id, name } })}
      {...(can(permissions, 'asset:checkout')
        ? {
            onConfirmHere: (assignment: string) =>
              router.push({ pathname: '/hand-over/[assignment]', params: { assignment } }),
          }
        : {})}
      onViewQueue={() => router.push('/queue')}
      onAction={(kind, card) => {
        rememberCard(value, card);
        router.push({ pathname: '/custody/[code]', params: { code: value, action: kind } });
      }}
      onLogRepair={(card) => {
        rememberCard(value, card);
        router.push({ pathname: '/repair/[code]', params: { code: value, mode: 'open' } });
      }}
      onCloseRepair={(card, repair) => {
        rememberCard(value, card);
        router.push({
          pathname: '/repair/[code]',
          params: { code: value, mode: 'close', repair: repair.id },
        });
      }}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/scan'))}
    />
  );
}
