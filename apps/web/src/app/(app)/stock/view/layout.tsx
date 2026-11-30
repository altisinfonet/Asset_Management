import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** An accessory or a consumable: `accessory:read` or `consumable:read` (WEB-24). */
export default function StockViewLayout({ children }: { children: ReactNode }) {
  return (
    <RequirePermission permission={['accessory:read', 'consumable:read']}>
      {children}
    </RequirePermission>
  );
}
