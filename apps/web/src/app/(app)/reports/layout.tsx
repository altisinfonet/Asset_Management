import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/**
 * The standard reports (M5-RPT-01, ED-72): `report:read` (Administrator, Asset manager, Auditor);
 * a Technician or a Viewer sees 403 (WEB-24).
 */
export default function ReportsLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="report:read">{children}</RequirePermission>;
}
