import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** The Snipe-IT importer needs `integration:manage` (Administrators, ED-71); others see the 403 screen. */
export default function SnipeItLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="integration:manage">{children}</RequirePermission>;
}
