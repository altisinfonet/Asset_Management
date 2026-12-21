import { router } from 'expo-router';
import { NetworkError } from '@/lib/auth-client';
import { useSession } from '@/lib/session';
import { useSupportEmail } from '@/lib/support-address';
import { sendSupportRequest } from '@/lib/support-api';
import { HelpScreen } from '@/screens/HelpScreen';

/** Help and support (M6-TOPS-06, ED-83), opened from the Me tab. */
export default function HelpRoute() {
  const { api, me, server } = useSession();
  const supportEmail = useSupportEmail(server?.url);
  return (
    <HelpScreen
      email={me?.user.email ?? null}
      supportEmail={supportEmail}
      onSend={(input) => {
        if (!api) return Promise.reject(new NetworkError());
        return sendSupportRequest(api, input);
      }}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    />
  );
}
