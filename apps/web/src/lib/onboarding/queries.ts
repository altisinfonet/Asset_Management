'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useAuth } from '@/lib/auth/auth-context';
import {
  ORGANISATION_MANAGE,
  onboardingApi,
  organisationSettingsApi,
  type Onboarding,
} from './api';

export const ONBOARDING_KEY = ['onboarding'] as const;
export const ORGANISATION_SETTINGS_KEY = ['organisation-settings'] as const;

/**
 * The set-up guide, for the people who may see it (`organisation:manage`): nobody else ever asks
 * for it, so other roles never see the guide, the dashboard card or the redirect.
 */
export function useOnboarding() {
  const { can } = useAuth();
  const allowed = can(ORGANISATION_MANAGE);
  const query = useQuery({
    queryKey: ONBOARDING_KEY,
    queryFn: () => onboardingApi.get(),
    staleTime: 30_000,
    retry: false,
    enabled: allowed,
  });
  return { ...query, allowed };
}

/** Puts a fresh guide document into the cache (every guide call answers the whole document). */
export function useSetOnboarding() {
  const client = useQueryClient();
  return useCallback((next: Onboarding) => client.setQueryData(ONBOARDING_KEY, next), [client]);
}

export function useOrganisationSettings(enabled = true) {
  return useQuery({
    queryKey: ORGANISATION_SETTINGS_KEY,
    queryFn: () => organisationSettingsApi.get(),
    retry: false,
    enabled,
  });
}
