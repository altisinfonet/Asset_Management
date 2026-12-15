import type { components } from '@assettracker/api-client';
import { operatorHttp } from './api';

/** The operator console's Languages page (ED-86): which languages customers may choose, and which are beta. */
export type OperatorLanguage = components['schemas']['OperatorLanguage'];

export const operatorLanguagesApi = {
  async list(signal?: AbortSignal): Promise<OperatorLanguage[]> {
    const { data } = await operatorHttp().GET('/v1/operator/languages', { signal });
    return (data as { data: OperatorLanguage[] }).data;
  },

  async update(
    code: OperatorLanguage['code'],
    body: { available?: boolean; beta?: boolean },
  ): Promise<OperatorLanguage> {
    const { data } = await operatorHttp().PATCH('/v1/operator/languages/{code}', {
      params: { path: { code } },
      body,
    });
    return data as OperatorLanguage;
  },
};
