import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** Receiving units creates assets: `asset:create` (WEB-24). */
export default function StockReceiveLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="asset:create">{children}</RequirePermission>;
}
