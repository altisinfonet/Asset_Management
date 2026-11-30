import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/**
 * The stock screens need `accessory:read`, `consumable:read` or `asset:read` (the Models tab,
 * M2-REG-04); other roles see the 403 screen (WEB-24). Each page below asks for what it shows.
 */
export default function StockLayout({ children }: { children: ReactNode }) {
  return (
    <RequirePermission permission={['accessory:read', 'consumable:read', 'asset:read']}>
      {children}
    </RequirePermission>
  );
}
