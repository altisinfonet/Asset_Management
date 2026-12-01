import { router } from 'expo-router';
import { SetupQrScreen } from '@/screens/SetupQrScreen';

export default function SetupQr() {
  return (
    <SetupQrScreen
      onScanned={(link) =>
        router.replace({
          pathname: '/connect',
          params: { server: link.server, ...(link.tenant ? { tenant: link.tenant } : {}) },
        })
      }
      onCancel={() => router.back()}
    />
  );
}
