import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** One model's units by state (M2-REG-04) need `asset:read` (WEB-24). */
export default function StockModelLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="asset:read">{children}</RequirePermission>;
}
