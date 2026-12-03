import type { ReactNode } from 'react';
import { OperatorSessionProvider } from '@/lib/operator/session';

/**
 * The operator console (M4-TOPS-01, ED-58) lives outside the `(app)` group: no tenant auth guard, no
 * application shell. Its own session provider reads `GET /v1/operator/auth/me`.
 */
export default function OperatorLayout({ children }: { children: ReactNode }) {
  return <OperatorSessionProvider>{children}</OperatorSessionProvider>;
}
