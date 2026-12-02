import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { cardFor } from '@/lib/asset-card';
import { useOutbox } from '@/lib/outbox-context';
import { nativeUploader } from '@/lib/outbox-files';
import { useSession } from '@/lib/session';
import { RepairScreen } from '@/screens/RepairScreen';

/** The repair sheet (MOB-08): `/repair/<label code>?mode=open` or `?mode=close&repair=<id>`. */
export default function RepairRoute() {
  const { api, me } = useSession();
  const outbox = useOutbox();
  const params = useLocalSearchParams<{ code: string; mode?: string; repair?: string }>();
  const code = String(params.code ?? '');
  const mode = params.mode === 'close' ? 'close' : 'open';
  const [start] = useState(() => cardFor(code));
  return (
    <RepairScreen
      key={`${code}-${mode}-${params.repair ?? ''}`}
      api={api}
      mode={mode}
      code={code}
      repairId={params.repair ? String(params.repair) : null}
      {...(start ? { start } : {})}
      currency={me?.tenant.base_currency ?? 'USD'}
      outbox={outbox}
      uploader={nativeUploader}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
    />
  );
}
