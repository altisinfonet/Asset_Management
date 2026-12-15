import { ApiError } from '@assettracker/api-client';
import { t } from '@/i18n';
import { NetworkError } from './auth-client';

/** One field error of a `422` (or of a refused bulk item). */
export interface FieldProblem {
  pointer?: string;
  code?: string;
  message?: string;
}

export interface Problem {
  status: number;
  code?: string;
  detail?: string;
  errors: FieldProblem[];
}

/** The problem body (RFC 9457) of an `ApiError`: status, machine code, detail and field errors. */
export function problemOf(err: unknown): Problem | null {
  if (!(err instanceof ApiError)) return null;
  const body = (err.body ?? {}) as { code?: unknown; detail?: unknown; errors?: unknown };
  return {
    status: err.status,
    ...(typeof body.code === 'string' ? { code: body.code } : {}),
    ...(typeof body.detail === 'string' && body.detail ? { detail: body.detail } : {}),
    errors: Array.isArray(body.errors) ? (body.errors as FieldProblem[]) : [],
  };
}

/** The words every flow uses when nothing came back. */
export const OFFLINE_TEXT = {
  // getters: read in the language of the moment, never frozen at import (0.8.0)
  get title() {
    return t('common.offline.title');
  },
  get body() {
    return t('common.offline.body');
  },
};

export function isOffline(err: unknown): boolean {
  return err instanceof NetworkError;
}
