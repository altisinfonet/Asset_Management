'use client';

import { useEffect } from 'react';
import { installGlobalErrorHandlers } from '@/lib/error-reporting';

/** Installs the window error handlers of error tracking once (M6-MON-01; nothing when it is off). */
export function ErrorReporting() {
  useEffect(() => installGlobalErrorHandlers(), []);
  return null;
}
