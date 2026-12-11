import type { Tx } from '../tenancy/index.js';

/**
 * A person's roles as the support email and the operator console name them: `Administrator, Technician (location)`
 * (a role of the whole organisation by its name, a narrower one with its scope), by name; `''` without any role.
 * Read under the organisation's RLS context.
 */
export async function supportRoles(tx: Tx, userId: string): Promise<string> {
  const roles = await tx.$queryRaw<Array<{ name: string; scope_type: string }>>`
    select r.name, ra.scope_type
      from app.role_assignment ra
      join app.role r on r.id = ra.role_id
     where ra.user_id = ${userId}::uuid
     order by r.name, ra.scope_type`;
  return roles
    .map((x) => (x.scope_type === 'tenant' ? x.name : `${x.name} (${x.scope_type})`))
    .join(', ')
    .slice(0, 300);
}
