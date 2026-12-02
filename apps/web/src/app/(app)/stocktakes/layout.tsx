import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/auth/access-denied';

/** The stocktakes need `stocktake:read` (never a Viewer, ED-51); other roles see the 403 screen (WEB-24). */
export default function StocktakesLayout({ children }: { children: ReactNode }) {
  return <RequirePermission permission="stocktake:read">{children}</RequirePermission>;
}
