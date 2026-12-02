import { router, useLocalSearchParams } from 'expo-router';
import { useOutbox } from '@/lib/outbox-context';
import { nativeUploader } from '@/lib/outbox-files';
import { useSession } from '@/lib/session';
import { QuickCreateScreen } from '@/screens/QuickCreateScreen';

/** Quick-create from a scan (MOB-09): `/create?code=<what was scanned>`. */
export default function CreateRoute() {
  const { api } = useSession();
  const outbox = useOutbox();
  const params = useLocalSearchParams<{ code?: string }>();
  const code = String(params.code ?? '');
  return (
    <QuickCreateScreen
      key={code}
      api={api}
      code={code}
      outbox={outbox}
      uploader={nativeUploader}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/scan'))}
      onOpenAsset={(labelCode) =>
        router.replace({ pathname: '/asset/[code]', params: { code: labelCode } })
      }
    />
  );
}
