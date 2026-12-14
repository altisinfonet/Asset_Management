import { startOfDayInZone } from '@assettracker/schemas';
import { organisationTimeZone } from '@/lib/time-zone';
import type { AuditActorType, AuditLogQuery } from './api';

/**
 * The audit log screen's filters, kept in its address (like the asset list and the reports, ED-69)
 * so a reload or a copied link opens the same view. Dates are the organisation's days (ED-84; `from` inclusive, `to`
 * inclusive: the query asks for everything before the next day).
 */
export interface AuditViewState {
  actor: string;
  actorType: '' | AuditActorType;
  entityType: string;
  entityId: string;
  action: string;
  from: string;
  to: string;
}

export const EMPTY_AUDIT_VIEW: AuditViewState = {
  actor: '',
  actorType: '',
  entityType: '',
  entityId: '',
  action: '',
  from: '',
  to: '',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTOR_TYPES: readonly AuditActorType[] = [
  'user',
  'api_key',
  'integration',
  'system',
  // ED-82: the support sessions of the Asset Tracker team
  'support',
];

/** Address parameter of each filter. */
const PARAM: Record<keyof AuditViewState, string> = {
  actor: 'actor',
  actorType: 'actor_type',
  entityType: 'entity_type',
  entityId: 'entity_id',
  action: 'action',
  from: 'from',
  to: 'to',
};

const day = (value: string | null) => (value && DAY.test(value) ? value : '');
const short = (value: string | null, max: number) => (value ?? '').trim().slice(0, max);

/** Reads the filters from the address; values that cannot be right are dropped. */
export function auditViewFromParams(params: { get(name: string): string | null }): AuditViewState {
  const actor = params.get(PARAM.actor) ?? '';
  const entityId = params.get(PARAM.entityId) ?? '';
  const actorType = params.get(PARAM.actorType) ?? '';
  return {
    actor: UUID.test(actor) ? actor : '',
    actorType: (ACTOR_TYPES as readonly string[]).includes(actorType)
      ? (actorType as AuditActorType)
      : '',
    entityType: short(params.get(PARAM.entityType), 60),
    entityId: UUID.test(entityId) ? entityId : '',
    action: short(params.get(PARAM.action), 100),
    from: day(params.get(PARAM.from)),
    to: day(params.get(PARAM.to)),
  };
}

/** The address (query string) of a state; empty filters are left out. */
export function auditParamsFromView(state: AuditViewState): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of Object.keys(PARAM) as Array<keyof AuditViewState>) {
    if (state[key]) params.set(PARAM[key], state[key]);
  }
  return params;
}

/** The day after a UTC day (`2026-12-08` -> `2026-12-09`). */
export function nextDay(value: string): string {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The query of `GET /v1/audit-log` (and the export's filters) for a state: `from` at the start of
 * its day, `to` up to the end of its day (the API's `to` is exclusive).
 */
export function auditQueryFromView(state: AuditViewState): AuditLogQuery {
  const query: AuditLogQuery = {};
  if (state.actor) query.actor_user_id = state.actor;
  if (state.actorType) query.actor_type = state.actorType;
  if (state.entityType) query.entity_type = state.entityType;
  if (state.entityId) query.entity_id = state.entityId;
  if (state.action) query.action = state.action;
  // ED-84: a day starts at midnight in the organisation's zone (UTC while it is not known)
  const zone = organisationTimeZone() ?? 'UTC';
  if (state.from) query.from = startOfDayInZone(zone, state.from).toISOString();
  if (state.to) query.to = startOfDayInZone(zone, nextDay(state.to)).toISOString();
  return query;
}

/** True when any filter is set. */
export const hasAuditFilters = (state: AuditViewState): boolean =>
  Object.values(state).some((value) => value !== '');
