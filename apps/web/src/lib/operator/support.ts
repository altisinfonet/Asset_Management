import type { components } from '@assettracker/api-client';
import { useEffect, useState } from 'react';
import { routes } from '@/lib/routes';
import { operatorHttp } from './api';

/**
 * The support console, the operator console's side (M6-TOPS-04, ED-82), on the operator session:
 *  - `GET /v1/operator/support-grants`: the organisations whose Administrator granted support access;
 *  - `POST /v1/operator/organisations/{id}/support-sessions` (the authenticator code again and a reason):
 *    sets the support cookie in this browser; the console then opens the customer's app (`/`) with a
 *    full page load, which shows the support banner;
 *  - `GET /v1/operator/support-sessions` and `POST /v1/operator/support-sessions/{id}/end`.
 * Without a grant there is no way to look in: the console offers Start support session only on a grant.
 */
export type OperatorSupportGrant = components['schemas']['OperatorSupportGrant'];
export type OperatorSupportSession = components['schemas']['OperatorSupportSession'];
export type OperatorSupportSessionStart = components['schemas']['OperatorSupportSessionStart'];

export const operatorSupportApi = {
  async grants(signal?: AbortSignal): Promise<OperatorSupportGrant[]> {
    const { data } = await operatorHttp().GET('/v1/operator/support-grants', { signal });
    return (data as { data: OperatorSupportGrant[] }).data;
  },

  async start(
    organisationId: string,
    body: OperatorSupportSessionStart,
  ): Promise<OperatorSupportSession> {
    const { data } = await operatorHttp().POST('/v1/operator/organisations/{id}/support-sessions', {
      params: { path: { id: organisationId } },
      body,
    });
    return data as OperatorSupportSession;
  },

  async sessions(
    query: { organisation_id?: string } = {},
    signal?: AbortSignal,
  ): Promise<OperatorSupportSession[]> {
    const { data } = await operatorHttp().GET('/v1/operator/support-sessions', {
      params: { query },
      signal,
    });
    return (data as { data: OperatorSupportSession[] }).data;
  },

  async end(id: string): Promise<void> {
    await operatorHttp().POST('/v1/operator/support-sessions/{id}/end', {
      params: { path: { id } },
    });
  },
};

/**
 * The grants in force by organisation id, read with the organisations list (`reload` reads them again).
 * A failed read leaves the map empty (no Start support session offered), never an error on the list.
 */
export function useSupportGrants(reload: number): Map<string, OperatorSupportGrant> {
  const [grants, setGrants] = useState<Map<string, OperatorSupportGrant>>(() => new Map());
  useEffect(() => {
    const controller = new AbortController();
    operatorSupportApi
      .grants(controller.signal)
      .then((list) => setGrants(new Map(list.map((g) => [g.organisation_id, g]))))
      .catch(() => {
        // the organisations list reports a lost operator session; here: no grants, no Start
        if (!controller.signal.aborted) setGrants(new Map());
      });
    return () => controller.abort();
  }, [reload]);
  return grants;
}

/** Opens the customer's app in support mode (a full load: the support cookie is now set). */
export function openSupportView(): void {
  window.location.assign(routes.dashboard);
}
