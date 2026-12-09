'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { onPlanLimit } from '@/lib/auth/session-events';
import { useAuth } from '@/lib/auth/auth-context';
import { planApi } from './api';

export const PLAN_KEY = ['plan'] as const;

/**
 * The organisation's plan, usage and limits (`GET /v1/plan`) for every signed-in person: the 90 %
 * banner, the locked menu items and Settings > Plan and billing read it. Read again after a minute,
 * and at once when any call came back `403 plan-limit-reached` (the banner then says why).
 */
export function usePlan() {
  const auth = useAuth();
  const client = useQueryClient();
  const signedIn = auth.state.status === 'authenticated';
  useEffect(
    () => onPlanLimit(() => void client.invalidateQueries({ queryKey: PLAN_KEY })),
    [client],
  );
  return useQuery({
    queryKey: PLAN_KEY,
    queryFn: ({ signal }) => planApi.get(signal),
    staleTime: 60_000,
    retry: false,
    enabled: signedIn,
  });
}
