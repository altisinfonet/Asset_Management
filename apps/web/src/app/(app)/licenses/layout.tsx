import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** Software licences (M5-LIC-04): `license:read`, organisation-wide (ED-66); others see 403 (WEB-24). */
export default function LicensesLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="license:read">{children}</RequirePermission>;
}
