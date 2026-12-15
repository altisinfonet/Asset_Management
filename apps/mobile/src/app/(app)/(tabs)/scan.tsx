import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useI18n } from '@/i18n';
import { can } from '@/lib/home';
import { useSession } from '@/lib/session';
import { ScanScreen } from '@/screens/ScanScreen';

const INTENTS = ['checkout', 'checkin', 'transfer', 'repair'] as const;
type Intent = (typeof INTENTS)[number];

/**
 * The Scan tab. Opened from Home's Check out / Check in / Transfer / Repairs (`?then=<action>`), the next
 * scan opens the card with that action's sheet; a plain scan opens the card. An unknown code offers
 * **Create asset** to roles with `asset:create` (M3-FLOW-06).
 */
export default function Scan() {
  const { api, me } = useSession();
  const i18n = useI18n();
  const focused = useIsFocused();
  const { then } = useLocalSearchParams<{ then?: string }>();
  const intent = INTENTS.find((k): k is Intent => k === then);
  const mayCreate = can(me?.permissions ?? [], 'asset:create');
  return (
    <ScanScreen
      api={api}
      active={focused}
      subtitle={
        intent === 'repair'
          ? i18n.t('scan.subtitle.repair')
          : intent === 'checkout'
            ? i18n.t('scan.subtitle.checkout')
            : intent === 'checkin'
              ? i18n.t('scan.subtitle.checkin')
              : intent === 'transfer'
                ? i18n.t('scan.subtitle.transfer')
                : i18n.t('scan.subtitle.lookUp')
      }
      onOpenAsset={(code) => {
        if (intent) router.setParams({ then: '' });
        router.push({
          pathname: '/asset/[code]',
          params: intent ? { code, action: intent } : { code },
        });
      }}
      {...(mayCreate
        ? { onCreate: (raw: string) => router.push({ pathname: '/create', params: { code: raw } }) }
        : {})}
    />
  );
}
