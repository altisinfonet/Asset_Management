import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { cardFor } from '@/lib/asset-card';
import type { CustodyKind } from '@/lib/custody';
import { can } from '@/lib/home';
import { useOutbox } from '@/lib/outbox-context';
import { nativeUploader } from '@/lib/outbox-files';
import { useSession } from '@/lib/session';
import { CustodyScreen } from '@/screens/CustodyScreen';

const KINDS: CustodyKind[] = ['checkout', 'checkin', 'transfer'];

/** The sheet of a custody action: `/custody/<label code>?action=checkout|checkin|transfer`. */
export default function CustodyRoute() {
  const { api, me } = useSession();
  const outbox = useOutbox();
  const params = useLocalSearchParams<{ code: string; action: string }>();
  const code = String(params.code ?? '');
  const kind = KINDS.find((k) => k === params.action) ?? 'checkout';
  const [start] = useState(() => cardFor(code));
  const mayRepair = can(me?.permissions ?? [], 'repair:manage');
  const readsRepairs = can(me?.permissions ?? [], 'repair:read');
  const mayConfirm = can(me?.permissions ?? [], 'asset:checkout');
  return (
    <CustodyScreen
      key={`${code}-${kind}`}
      api={api}
      kind={kind}
      code={code}
      {...(start ? { start } : {})}
      outbox={outbox}
      uploader={nativeUploader}
      canReadRepairs={readsRepairs}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
      onScanNext={() => {
        router.dismissAll();
        router.navigate('/scan');
      }}
      {...(mayConfirm
        ? {
            onConfirmNow: (assignment: string) =>
              // push: Back returns to the done screen, where Undo may still be running
              router.push({ pathname: '/hand-over/[assignment]', params: { assignment } }),
          }
        : {})}
      {...(mayRepair
        ? {
            onLogRepair: () =>
              router.replace({ pathname: '/repair/[code]', params: { code, mode: 'open' } }),
          }
        : {})}
    />
  );
}
