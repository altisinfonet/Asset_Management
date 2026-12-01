import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { type CustodyKind, TITLES } from '@/lib/custody';
import { useSession } from '@/lib/session';
import { ScanScreen } from '@/screens/ScanScreen';

const KINDS: CustodyKind[] = ['checkout', 'checkin', 'transfer'];

/**
 * The Scan tab. Opened from Home's Check out / Check in / Transfer (`?then=<action>`), the next scan
 * opens the card with that action's sheet; a plain scan opens the card.
 */
export default function Scan() {
  const { api } = useSession();
  const focused = useIsFocused();
  const { then } = useLocalSearchParams<{ then?: string }>();
  const intent = KINDS.find((k) => k === then);
  return (
    <ScanScreen
      api={api}
      active={focused}
      subtitle={intent ? `Scan the asset to ${TITLES[intent].toLowerCase()}` : 'Look up an asset'}
      onOpenAsset={(code) => {
        if (intent) router.setParams({ then: '' });
        router.push({
          pathname: '/asset/[code]',
          params: intent ? { code, action: intent } : { code },
        });
      }}
    />
  );
}
