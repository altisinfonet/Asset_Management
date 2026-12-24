import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { generateToken, hashToken, IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import {
  assertIfMatch,
  type FieldError,
  type IfMatch,
  type ListQuery,
  type ListSpec,
  listPage,
  problem,
} from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { assertOwnerLoginUntouched } from '../sales-demo/policy.js';
import {
  afterTenantCommit,
  asBytes,
  isUniqueViolation,
  type Prisma,
  TenancyService,
  type Tx,
} from '../tenancy/index.js';
import { loadGrants, lowerEmail } from './access-data.js';
import type { AuthContext } from './auth-context.js';
import { AuthMailer } from './auth-mailer.service.js';
import { type SessionInfoDto, type UserDto, userDto } from './auth.dto.js';
import type { RoleAssignmentBody, UserCreateBody, UserUpdateBody } from './auth.schemas.js';
import { PERMISSIONS } from './permissions.js';
import {
  type GrantedRole,
  PolicyService,
  type PolicySubject,
  grantPermissions,
  locationScopeFor,
  permits,
} from './policy.service.js';
import { MfaService } from './mfa.service.js';
import { SessionService, sessionInfoDto } from './session.service.js';
import { PlanEnforcement } from '../control-plane/index.js';

export const userListSpec: ListSpec = {
  sortable: {
    display_name: { kind: 'string' },
    email: { kind: 'string' },
    created_at: { kind: 'date' },
  },
  defaultSort: 'display_name',
};

type UserListFilters = { status?: string; role_id?: string; q?: string; archived?: string };

/**
 * User management (M1-AUTH-07). Every method runs in ONE tenant transaction with its audit entry, and
 * several enforce rules beyond the permission check:
 *  - privilege escalation: nobody can grant a role holding permissions they do not hold themselves,
 *    nor change a user who holds permissions they do not hold;
 *  - the last active administrator cannot be removed, demoted, disabled or archived (409);
 *  - role changes, disabling and archiving revoke the user's sessions;
 *  - revoking an invitation archives the never-activated account (ED-14).
 * The sign-in rows (email lookup, invitation token, sessions, MFA) live on the sign-in pool (M4-DB-01, ED-61):
 * they change in an identity transaction at the END of the tenant one, after every check; a row whose foreign key
 * points at a user or invitation created in this transaction is written once it committed ({@link afterTenantCommit}).
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly policy: PolicyService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly mailer: AuthMailer,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly plans: PlanEnforcement,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  private subject(auth: AuthContext): PolicySubject {
    return { grants: auth.grants, keyScopes: auth.apiKeyScopes };
  }

  // -------------------------------------------------------------------------------------- reads

  async listRoles(auth: AuthContext) {
    const roles = await this.tx(auth, (trx) =>
      trx.role.findMany({ orderBy: [{ is_builtin: 'desc' }, { name: 'asc' }] }),
    );
    return {
      data: roles.map((r) => ({
        id: r.id,
        key: r.key,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        is_builtin: r.is_builtin,
      })),
    };
  }

  async listCompanies(auth: AuthContext) {
    const rows = await this.tx(auth, (trx) =>
      trx.company.findMany({
        where: { archived_at: null },
        orderBy: [{ is_default: 'desc' }, { name: 'asc' }],
      }),
    );
    return {
      data: rows.map((c) => ({ id: c.id, name: c.name, code: c.code, is_default: c.is_default })),
    };
  }

  async list(auth: AuthContext, query: ListQuery & UserListFilters) {
    return this.tx(auth, async (trx) => {
      const filter: Prisma.user_accountWhereInput = {
        ...(query.archived === 'only'
          ? { archived_at: { not: null } }
          : query.archived === 'include'
            ? {}
            : { archived_at: null }),
        ...(query.status ? { status: query.status } : {}),
        ...(query.role_id ? { role_assignment: { some: { role_id: query.role_id } } } : {}),
        ...(query.q
          ? {
              OR: [
                { display_name: { contains: query.q, mode: 'insensitive' } },
                { email: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const page = await listPage({
        query,
        spec: userListSpec,
        filters: {
          status: query.status,
          role_id: query.role_id,
          q: query.q,
          archived: query.archived,
        },
        fetch: ({ take, orderBy, where }) =>
          trx.user_account.findMany({
            where: where ? { AND: [filter, where as Prisma.user_accountWhereInput] } : filter,
            orderBy: orderBy as Prisma.user_accountOrderByWithRelationInput[],
            take,
          }) as Promise<
            Array<
              Record<string, unknown> &
                Awaited<ReturnType<typeof trx.user_account.findFirstOrThrow>>
            >
          >,
        count: () => trx.user_account.count({ where: filter }),
      });
      const ids = page.data.map((u) => u.id);
      const grantsByUser = await this.grantsFor(trx, ids);
      const persons = await this.personIdsFor(trx, ids);
      return {
        data: page.data.map((u) =>
          userDto(u, grantsByUser.get(u.id) ?? [], persons.get(u.id) ?? null),
        ),
        page: page.page,
      };
    });
  }

  /** The person record of each login account (M2-USR-03; `user_id` is unique per tenant). */
  private async personIdsFor(trx: Tx, userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await trx.person.findMany({
      where: { user_id: { in: userIds } },
      select: { id: true, user_id: true },
    });
    return new Map(rows.map((r) => [r.user_id!, r.id]));
  }

  private async grantsFor(trx: Tx, userIds: string[]): Promise<Map<string, GrantedRole[]>> {
    const out = new Map<string, GrantedRole[]>();
    if (userIds.length === 0) return out;
    const rows = await trx.role_assignment.findMany({
      where: { user_id: { in: userIds } },
      include: { role: { select: { key: true, permissions: true } } },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    for (const r of rows) {
      const list = out.get(r.user_id) ?? [];
      list.push({
        assignmentId: r.id,
        roleId: r.role_id,
        roleKey: r.role.key,
        permissions: r.role.permissions,
        scopeType: r.scope_type as GrantedRole['scopeType'],
        scopeCompanyId: r.scope_company_id,
        scopeLocationId: r.scope_location_id,
      });
      out.set(r.user_id, list);
    }
    return out;
  }

  async get(auth: AuthContext, id: string): Promise<{ user: UserDto; version: number }> {
    return this.tx(auth, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id } });
      if (!user) throw problem.notFound('User not found.');
      const person = (await this.personIdsFor(trx, [id])).get(id) ?? null;
      return { user: userDto(user, await loadGrants(trx, id), person), version: user.version };
    });
  }

  // ------------------------------------------------------------------------------------- create

  /** Checks the role set of a request and returns the matching role rows. */
  private async resolveRoles(
    trx: Tx,
    auth: AuthContext,
    assignments: RoleAssignmentBody[],
    /** Where the problem pointers of assignment `i` start (the request body is a list, or one assignment). */
    base: (i: number) => string = (i) => `/role_assignments/${i}`,
    /** The user's grants before this request: an existing company grant may be kept (AT-010). */
    existing: readonly GrantedRole[] = [],
  ): Promise<Map<string, { id: string; name: string; permissions: string[] }>> {
    // M6-BILL-02 (ED-77): a NEW location-scoped grant needs a plan with location scoping (Starter and higher); one
    // the user already holds is kept on every plan (a downgrade never widens anybody's access)
    const newLocationGrant = assignments.some(
      (a) =>
        a.scope_type === 'location' &&
        !existing.some(
          (g) =>
            g.scopeType === 'location' &&
            g.roleId === a.role_id &&
            (g.scopeLocationId ?? null) === (a.location_id ?? null),
        ),
    );
    if (newLocationGrant) await this.plans.assertFeature(auth.tenantId, 'location_scoping', trx);
    const errors: FieldError[] = [];
    const roleIds = [...new Set(assignments.map((a) => a.role_id))];
    const roles = await trx.role.findMany({ where: { id: { in: roleIds } } });
    const byId = new Map(roles.map((r) => [r.id, r]));
    const companies = new Set(
      (
        await trx.company.findMany({
          where: { id: { in: assignments.flatMap((a) => (a.company_id ? [a.company_id] : [])) } },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    const locationIds = assignments.flatMap((a) =>
      a.scope_type === 'location' && a.location_id ? [a.location_id] : [],
    );
    const locations = new Map(
      (locationIds.length > 0
        ? await trx.location.findMany({
            where: { id: { in: locationIds } },
            select: { id: true, archived_at: true, ancestor_ids: true },
          })
        : []
      ).map((l) => [l.id, l]),
    );
    assignments.forEach((a, i) => {
      const role = byId.get(a.role_id);
      if (!role) {
        errors.push({
          pointer: `${base(i)}/role_id`,
          message: 'Unknown role.',
          code: 'not-found',
        });
        return;
      }
      // AT-010 (ED-68 amendment 2026-12-07): a company scope is not enforced yet (it acts like the whole
      // organisation), so no NEW company grant is made; one the user already holds (same role, same company) is
      // kept as it is, so an edit of the user's other roles still works.
      if (
        a.scope_type === 'company' &&
        !existing.some(
          (g) =>
            g.scopeType === 'company' &&
            g.roleId === a.role_id &&
            (g.scopeCompanyId ?? null) === (a.company_id ?? null),
        )
      ) {
        errors.push({
          pointer: `${base(i)}/scope_type`,
          message:
            'Company-limited access is not available yet; grant the role for the whole organisation or a location.',
          code: 'company-scope-not-supported',
        });
        return;
      }
      if (a.scope_type === 'company' && (!a.company_id || !companies.has(a.company_id))) {
        errors.push({
          pointer: `${base(i)}/company_id`,
          message: 'A company-scoped assignment needs an existing company_id.',
          code: 'invalid',
        });
      }
      if (a.scope_type === 'location') {
        // M2-LOC-03 (ED-26): the grant covers the location and its whole subtree
        const loc = a.location_id ? locations.get(a.location_id) : undefined;
        if (!a.location_id || !loc || loc.archived_at) {
          errors.push({
            pointer: `${base(i)}/location_id`,
            message: 'A location-scoped assignment needs an existing, active location_id.',
            code: a.location_id ? 'not-found' : 'invalid',
          });
        }
        if (a.company_id) {
          errors.push({
            pointer: `${base(i)}/company_id`,
            message: 'A location-scoped assignment has no company_id.',
            code: 'invalid',
          });
        }
      }
      if (a.scope_type === 'company' && a.location_id) {
        errors.push({
          pointer: `${base(i)}/location_id`,
          message: 'A company-scoped assignment has no location_id.',
          code: 'invalid',
        });
      }
      if (a.scope_type === 'tenant' && (a.company_id || a.location_id)) {
        errors.push({
          pointer: `${base(i)}/scope_type`,
          message: 'A tenant-scoped assignment has no company_id or location_id.',
          code: 'invalid',
        });
      }
    });
    if (errors.length > 0) throw problem.validation(errors);
    // What each assignment really confers: a location-scoped one never carries the org-only permissions
    // (ED-26), so a grantor need not hold those to grant the role at a location (since ED-66 every built-in
    // role reads licences, an org-only permission).
    const conferred = (a: (typeof assignments)[number]): readonly string[] => {
      const role = byId.get(a.role_id)!;
      return grantPermissions({ permissions: role.permissions, scopeType: a.scope_type });
    };
    for (const a of assignments) {
      if (!this.policy.canGrantRole(this.subject(auth), conferred(a))) {
        throw problem.forbidden('You cannot grant a role with more privileges than your own.');
      }
    }
    // M2-LOC-03 (ED-26): nobody grants a permission wider than they hold it. Granting org-wide
    // needs each permission of the role org-wide; granting at a location needs each permission
    // org-wide or in a subtree that contains that location.
    for (const a of assignments) {
      const target =
        a.scope_type === 'location' ? (locations.get(a.location_id!)?.ancestor_ids ?? []) : null;
      for (const permission of PERMISSIONS.filter((p) => permits(conferred(a), p))) {
        const held = locationScopeFor(auth.grants, permission);
        if (held === null) continue;
        if (target === null || !held.some((root) => target.includes(root))) {
          throw problem.forbidden(
            'You cannot grant a role wider than you hold it: some of its permissions are limited to a location for you.',
          );
        }
      }
    }
    return byId;
  }

  async create(auth: AuthContext, body: UserCreateBody) {
    if (body.send_invite && body.status !== undefined && body.status !== 'invited') {
      throw problem.validation([
        {
          pointer: '/status',
          message:
            'An invited user starts as "invited"; use send_invite=false to create an active or disabled account.',
          code: 'invalid',
        },
      ]);
    }
    const email = lowerEmail(body.email);
    const status = body.send_invite ? 'invited' : (body.status ?? 'invited');
    const userId = uuidv7();

    try {
      const result = await this.tx(auth, async (trx) => {
        // M6-BILL-02 (ED-77): a user limit exists only when an operator set one (every plan: unlimited users)
        await this.plans.assertUserCapacity(trx, auth.tenantId, 1);
        const roles = await this.resolveRoles(trx, auth, body.role_assignments);
        const existing = await trx.user_account.count({
          where: { archived_at: null, email: { equals: email, mode: 'insensitive' } },
        });
        if (existing > 0) throw problem.conflict('A user with this email already exists.');
        // An archived account's identity row is removed on archive, so the address is free again.

        const user = await trx.user_account.create({
          data: {
            id: userId,
            tenant_id: auth.tenantId,
            email,
            display_name: body.display_name,
            status,
            locale: body.locale ?? null,
            timezone: body.timezone ?? null,
            created_by: auth.userId,
          },
        });
        await trx.role_assignment.createMany({
          data: body.role_assignments.map((a) => ({
            id: uuidv7(),
            tenant_id: auth.tenantId,
            user_id: userId,
            role_id: a.role_id,
            scope_type: a.scope_type,
            scope_company_id: a.scope_type === 'company' ? (a.company_id ?? null) : null,
            scope_location_id: a.scope_type === 'location' ? (a.location_id ?? null) : null,
            created_by: auth.userId,
          })),
        });
        // The email lookup points at the new user row: written once this transaction committed (ED-61).
        afterTenantCommit(() =>
          this.identity.tx((itx) =>
            itx.login_identity.create({
              data: {
                tenant_id: auth.tenantId,
                user_id: userId,
                email_lower: email,
                status: status === 'disabled' ? 'disabled' : 'active',
              },
            }),
          ),
        );
        await this.audit.write(trx, {
          action: 'user.created',
          entityType: 'user',
          entityId: userId,
          after: {
            email,
            display_name: body.display_name,
            status,
            role_ids: body.role_assignments.map((a) => a.role_id),
          },
        });
        const grants = await loadGrants(trx, userId);
        if (body.send_invite) {
          const primary = roles.get(body.role_assignments[0]!.role_id)!;
          const issued = await this.issueInvitation(
            trx,
            auth,
            userId,
            body.role_assignments[0]!.role_id,
          );
          await this.audit.write(trx, {
            action: 'user.invited',
            entityType: 'user',
            entityId: userId,
            meta: {
              invitation_id: issued.invitationId,
              expires_at: issued.expiresAt.toISOString(),
            },
          });
          const tenant = await trx.tenant.findUniqueOrThrow({
            where: { id: auth.tenantId },
            select: { name: true },
          });
          // Inside the tenant transaction (ADR 0004): the invitation mail exists iff the user does.
          await this.mailer.invitation({
            to: email,
            displayName: body.display_name,
            tenantName: tenant.name,
            roleName: primary.name,
            token: issued.token,
            expiresAt: issued.expiresAt,
            invitedBy: auth.user.displayName,
          });
        }
        const personId = (await this.personIdsFor(trx, [userId])).get(userId) ?? null;
        return { user, grants, personId };
      });
      return {
        user: userDto(result.user, result.grants, result.personId),
        version: result.user.version,
      };
    } catch (err) {
      if (isUniqueViolation(err)) throw problem.conflict('A user with this email already exists.');
      throw err;
    }
  }

  /**
   * Creates an invitation row and its single-use token (hashed). Replaces any earlier invitation's token. The token
   * row points at the new invitation row, so it is written once the tenant transaction committed (ED-61); the
   * mail queued in that transaction is sent by the worker after the commit, so the link works when it arrives.
   * The email lookup of the invited user is (re)written with it: a resend also repairs a missing one.
   */
  private async issueInvitation(trx: Tx, auth: AuthContext, userId: string, roleId: string) {
    const token = generateToken();
    const expiresAt = new Date(Date.now() + this.config.INVITATION_TTL_DAYS * 86_400_000);
    const user = await trx.user_account.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const invitationId = uuidv7();
    await trx.invitation.create({
      data: {
        id: invitationId,
        tenant_id: auth.tenantId,
        user_id: userId,
        email: user.email,
        role_id: roleId,
        expires_at: expiresAt,
        created_by: auth.userId,
      },
    });
    const tenantId = auth.tenantId;
    afterTenantCommit(() =>
      this.identity.tx(async (itx) => {
        await itx.login_identity.upsert({
          where: { tenant_id_user_id: { tenant_id: tenantId, user_id: userId } },
          create: { tenant_id: tenantId, user_id: userId, email_lower: lowerEmail(user.email) },
          update: {},
        });
        await itx.invitation_token.create({
          data: {
            token_hash: asBytes(hashToken(token)),
            tenant_id: tenantId,
            invitation_id: invitationId,
            expires_at: expiresAt,
          },
        });
      }),
    );
    return { token, expiresAt, invitationId };
  }

  // --------------------------------------------------------------------------------- update/archive

  /** The caller may only touch users that hold no permission the caller lacks. */
  private assertManageable(auth: AuthContext, targetGrants: readonly GrantedRole[]): void {
    const targetPerms = [...new Set(targetGrants.flatMap((g) => g.permissions))];
    if (!this.policy.canManageUserWith(this.subject(auth), targetPerms)) {
      throw problem.forbidden('You cannot manage a user who has more privileges than you.');
    }
  }

  private isAdmin(grants: readonly GrantedRole[]): boolean {
    return grants.some((g) => g.scopeType === 'tenant' && g.permissions.includes('*'));
  }

  /** 409 unless an ACTIVE administrator other than `exceptUserId` remains. */
  private async assertAnotherAdmin(trx: Tx, exceptUserId: string): Promise<void> {
    const others = await trx.user_account.count({
      where: {
        id: { not: exceptUserId },
        status: 'active',
        archived_at: null,
        role_assignment: { some: { scope_type: 'tenant', role: { permissions: { has: '*' } } } },
      },
    });
    if (others === 0) {
      throw problem.conflict(
        'The last active administrator cannot be removed, demoted, disabled or archived.',
      );
    }
  }

  async update(auth: AuthContext, id: string, ifMatch: IfMatch, body: UserUpdateBody) {
    const email = body.email === undefined ? undefined : lowerEmail(body.email);
    try {
      const out = await this.tx(auth, async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id } });
        if (!user || user.archived_at) throw problem.notFound('User not found.');
        assertIfMatch(ifMatch, user.version);
        const before = await loadGrants(trx, id);
        this.assertManageable(auth, before);
        // ED-110: before anything is written, the sales demo Owner's login is the Owner's alone
        if (
          (body.status !== undefined && body.status !== user.status) ||
          (email !== undefined && email !== lowerEmail(user.email))
        ) {
          await assertOwnerLoginUntouched(trx, auth, user.id);
        }
        // Review 2026-12-16 (M2): an Administrator's "disable" of a login being deleted (already switched off) is
        // remembered on the deletion, so the person's cancel link brings the login back DISABLED, not active.
        if (body.status === 'disabled') {
          const marked = await this.identity.tx((itx) =>
            itx.account_deletion.updateMany({
              where: {
                tenant_id: auth.tenantId,
                user_id: id,
                status: 'scheduled',
                OR: [{ previous_status: null }, { previous_status: { not: 'disabled' } }],
              },
              data: { previous_status: 'disabled' },
            }),
          );
          if (marked.count > 0) {
            await this.audit.write(trx, {
              action: 'user.updated',
              entityType: 'user',
              entityId: id,
              after: { status_after_cancelled_deletion: 'disabled' },
              meta: { during_deletion: true },
            });
          }
        }
        // ED-80: a login being deleted keeps its status and address until it is erased or the deletion is cancelled
        if (
          (body.status !== undefined && body.status !== user.status) ||
          (email !== undefined && email !== lowerEmail(user.email))
        ) {
          const deleting = await this.identity.tx((itx) =>
            itx.account_deletion.count({
              where: { tenant_id: auth.tenantId, user_id: id, status: 'scheduled' },
            }),
          );
          if (deleting > 0) {
            throw problem.conflict(
              'This account is being deleted. Cancel the deletion first (DELETE /v1/users/{id}/deletion).',
            );
          }
        }

        let revokeSessions = false;
        let roleChanged = false;
        // ED-61: the sign-in rows change at the end, after every check below.
        let loginEmail: string | undefined;
        let loginStatus: 'active' | 'disabled' | undefined;
        const data: Prisma.user_accountUpdateInput = { updated_by: auth.userId };
        if (body.display_name !== undefined) data.display_name = body.display_name;
        if (body.locale !== undefined) data.locale = body.locale;
        if (body.timezone !== undefined) data.timezone = body.timezone;

        if (email !== undefined && email !== lowerEmail(user.email)) {
          const taken = await trx.user_account.count({
            where: {
              id: { not: id },
              archived_at: null,
              email: { equals: email, mode: 'insensitive' },
            },
          });
          if (taken > 0) throw problem.conflict('A user with this email already exists.');
          data.email = email;
          loginEmail = email;
          // ED-65: an address set by an administrator is not proven. The login loses its password, its
          // outstanding reset and invitation links and every sign-in (the caller's own too), so only a link
          // mailed to the NEW address opens it again; otherwise a switch (ED-59) would reach that
          // address's logins in other organisations.
          revokeSessions = true;
        }

        if (body.status !== undefined && body.status !== user.status) {
          if (user.id === auth.userId && body.status !== 'active') {
            throw problem.conflict('You cannot disable your own account.');
          }
          if (body.status === 'invited') {
            throw problem.validation([
              {
                pointer: '/status',
                message: 'A user cannot be moved back to "invited".',
                code: 'invalid',
              },
            ]);
          }
          if (body.status === 'disabled') {
            if (this.isAdmin(before) && user.status === 'active')
              await this.assertAnotherAdmin(trx, id);
            loginStatus = 'disabled';
            revokeSessions = true;
          } else {
            const credential = await this.identity.tx((itx) =>
              itx.credential.count({ where: { user_id: id } }),
            );
            if (credential === 0) {
              throw problem.conflict(
                'This user never accepted the invitation. Resend it instead of activating the account.',
              );
            }
            loginStatus = 'active';
          }
          data.status = body.status;
        }

        if (body.role_assignments !== undefined) {
          const roles = await this.resolveRoles(
            trx,
            auth,
            body.role_assignments,
            undefined,
            before,
          );
          const key = (a: {
            role_id: string;
            scope_type: string;
            company_id?: string | null;
            location_id?: string | null;
          }) =>
            `${a.role_id}|${a.scope_type}|${a.scope_type === 'company' ? (a.company_id ?? '') : ''}|${
              a.scope_type === 'location' ? (a.location_id ?? '') : ''
            }`;
          const wanted = new Map(body.role_assignments.map((a) => [key(a), a]));
          const current = new Map(
            before.map((g) => [
              key({
                role_id: g.roleId,
                scope_type: g.scopeType,
                company_id: g.scopeCompanyId,
                location_id: g.scopeLocationId,
              }),
              g,
            ]),
          );
          const removed = [...current.entries()].filter(([k]) => !wanted.has(k));
          const added = [...wanted.entries()].filter(([k]) => !current.has(k));
          if (removed.length > 0 || added.length > 0) {
            await assertOwnerLoginUntouched(trx, auth, user.id);
            roleChanged = true;
            const willBeAdmin = body.role_assignments.some(
              (a) => a.scope_type === 'tenant' && roles.get(a.role_id)?.permissions.includes('*'),
            );
            if (this.isAdmin(before) && !willBeAdmin && user.status === 'active') {
              await this.assertAnotherAdmin(trx, id);
            }
            if (removed.length > 0) {
              await trx.role_assignment.deleteMany({
                where: { id: { in: removed.map(([, g]) => g.assignmentId) } },
              });
            }
            if (added.length > 0) {
              await trx.role_assignment.createMany({
                data: added.map(([, a]) => ({
                  id: uuidv7(),
                  tenant_id: auth.tenantId,
                  user_id: id,
                  role_id: a.role_id,
                  scope_type: a.scope_type,
                  scope_company_id: a.scope_type === 'company' ? (a.company_id ?? null) : null,
                  scope_location_id: a.scope_type === 'location' ? (a.location_id ?? null) : null,
                  created_by: auth.userId,
                })),
              });
            }
            revokeSessions = true;
          }
        }

        const updated = await trx.user_account.update({ where: { id }, data });
        const after = await loadGrants(trx, id);
        const invitationIds =
          loginEmail === undefined
            ? []
            : (
                await trx.invitation.findMany({
                  where: { user_id: id, status: 'pending' },
                  select: { id: true },
                })
              ).map((i) => i.id);
        const revoked = await this.identity.tx(async (itx) => {
          if (loginEmail !== undefined || loginStatus !== undefined) {
            await itx.login_identity.updateMany({
              where: { user_id: id },
              data: {
                ...(loginEmail !== undefined ? { email_lower: loginEmail } : {}),
                ...(loginStatus !== undefined ? { status: loginStatus } : {}),
              },
            });
          }
          if (loginEmail !== undefined) {
            await itx.credential.deleteMany({ where: { tenant_id: auth.tenantId, user_id: id } });
            await itx.password_reset_token.deleteMany({ where: { user_id: id } });
            // ED-98: a Google or Microsoft account linked to the old address no longer signs in to the login
            await itx.external_identity.deleteMany({
              where: { tenant_id: auth.tenantId, user_id: id },
            });
            if (invitationIds.length > 0) {
              await itx.invitation_token.deleteMany({
                where: { tenant_id: auth.tenantId, invitation_id: { in: invitationIds } },
              });
            }
          }
          if (!revokeSessions) return 0;
          // Editing yourself must not sign you out of the request you are making, except when the email
          // changed (ED-65: the new address is not proven).
          return this.sessions.revokeAll(
            itx,
            auth.tenantId,
            id,
            id === auth.userId && loginEmail === undefined
              ? (auth.sessionId ?? undefined)
              : undefined,
          );
        });
        await this.audit.write(trx, {
          action: roleChanged ? 'user.role_changed' : 'user.updated',
          entityType: 'user',
          entityId: id,
          before: {
            email: user.email,
            display_name: user.display_name,
            status: user.status,
            role_ids: before.map((g) => g.roleId),
          },
          after: {
            email: updated.email,
            display_name: updated.display_name,
            status: updated.status,
            role_ids: after.map((g) => g.roleId),
          },
          meta: { sessions_revoked: revoked },
        });
        const personId = (await this.personIdsFor(trx, [id])).get(id) ?? null;
        return { user: updated, grants: after, personId };
      });
      return { user: userDto(out.user, out.grants, out.personId), version: out.user.version };
    } catch (err) {
      if (isUniqueViolation(err)) throw problem.conflict('A user with this email already exists.');
      throw err;
    }
  }

  async archive(auth: AuthContext, id: string, ifMatch: IfMatch): Promise<void> {
    await this.tx(auth, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id } });
      if (!user || user.archived_at) throw problem.notFound('User not found.');
      assertIfMatch(ifMatch, user.version);
      if (id === auth.userId) throw problem.conflict('You cannot archive your own account.');
      await assertOwnerLoginUntouched(trx, auth, user.id);
      const grants = await loadGrants(trx, id);
      this.assertManageable(auth, grants);
      if (this.isAdmin(grants) && user.status === 'active') await this.assertAnotherAdmin(trx, id);

      await trx.user_account.update({
        where: { id },
        data: { status: 'disabled', archived_at: new Date(), updated_by: auth.userId },
      });
      await trx.invitation.updateMany({
        where: { user_id: id, status: 'pending' },
        data: { status: 'revoked' },
      });
      const invitationIds = (
        await trx.invitation.findMany({ where: { user_id: id }, select: { id: true } })
      ).map((i) => i.id);
      // Free the address (unique per tenant) and stop any further sign-in (one sign-in transaction, ED-61).
      const revoked = await this.identity.tx(async (itx) => {
        await itx.login_identity.deleteMany({ where: { user_id: id } });
        if (invitationIds.length > 0) {
          await itx.invitation_token.deleteMany({
            where: { tenant_id: auth.tenantId, invitation_id: { in: invitationIds } },
          });
        }
        await itx.password_reset_token.deleteMany({ where: { user_id: id } });
        return this.sessions.revokeAll(itx, auth.tenantId, id);
      });
      await this.audit.write(trx, {
        action: 'user.archived',
        entityType: 'user',
        entityId: id,
        before: { email: user.email, status: user.status },
        meta: { sessions_revoked: revoked },
      });
    });
  }

  // ------------------------------------------------------------ one role assignment (ED-27)

  /** The most role assignments one user can hold (the same limit as `PATCH /v1/users/{id}`). */
  private static readonly MAX_ASSIGNMENTS = 20;

  /** Does the set give its holder `user:manage` for the whole organisation (company counts as org-wide, ED-26)? */
  private grantsOrgUserManage(grants: readonly GrantedRole[]): boolean {
    return grants.some((g) => g.scopeType !== 'location' && permits(g.permissions, 'user:manage'));
  }

  /**
   * Adds ONE role assignment to a user (ED-27). Same rules as the role set of `PATCH`: nobody grants a
   * role with permissions they lack, nor wider than they hold them (ED-26), and a location-scoped grant
   * never carries the org-only permissions. Revokes the target's sessions; audited.
   */
  async addRoleAssignment(
    auth: AuthContext,
    id: string,
    ifMatch: IfMatch,
    body: RoleAssignmentBody,
  ) {
    try {
      const out = await this.tx(auth, async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id } });
        if (!user || user.archived_at) throw problem.notFound('User not found.');
        assertIfMatch(ifMatch, user.version);
        const before = await loadGrants(trx, id);
        this.assertManageable(auth, before);
        await assertOwnerLoginUntouched(trx, auth, user.id);
        if (before.length >= UsersService.MAX_ASSIGNMENTS) {
          throw problem.conflict(
            `A user can hold at most ${UsersService.MAX_ASSIGNMENTS} role assignments.`,
          );
        }
        const roles = await this.resolveRoles(trx, auth, [body], () => '', before);
        const role = roles.get(body.role_id)!;
        const companyId = body.scope_type === 'company' ? (body.company_id ?? null) : null;
        const locationId = body.scope_type === 'location' ? (body.location_id ?? null) : null;
        if (
          before.some(
            (g) =>
              g.roleId === body.role_id &&
              g.scopeType === body.scope_type &&
              g.scopeCompanyId === companyId &&
              g.scopeLocationId === locationId,
          )
        ) {
          throw problem.conflict('This user already holds this role with the same scope.');
        }
        const assignmentId = uuidv7();
        await trx.role_assignment.create({
          data: {
            id: assignmentId,
            tenant_id: auth.tenantId,
            user_id: id,
            role_id: body.role_id,
            scope_type: body.scope_type,
            scope_company_id: companyId,
            scope_location_id: locationId,
            created_by: auth.userId,
          },
        });
        const updated = await trx.user_account.update({
          where: { id },
          data: { updated_by: auth.userId },
        });
        const after = await loadGrants(trx, id);
        const revoked = await this.identity.tx((itx) =>
          this.sessions.revokeAll(
            itx,
            auth.tenantId,
            id,
            id === auth.userId ? (auth.sessionId ?? undefined) : undefined,
          ),
        );
        await this.audit.write(trx, {
          action: 'user.role_assigned',
          entityType: 'user',
          entityId: id,
          before: { role_ids: before.map((g) => g.roleId) },
          after: { role_ids: after.map((g) => g.roleId) },
          meta: {
            assignment_id: assignmentId,
            role_id: role.id,
            role_name: role.name,
            scope_type: body.scope_type,
            scope_company_id: companyId,
            scope_location_id: locationId,
            sessions_revoked: revoked,
          },
        });
        const personId = (await this.personIdsFor(trx, [id])).get(id) ?? null;
        return { user: updated, grants: after, personId };
      });
      return { user: userDto(out.user, out.grants, out.personId), version: out.user.version };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw problem.conflict('This user already holds this role with the same scope.');
      }
      throw err;
    }
  }

  /**
   * Removes ONE role assignment of a user (ED-27). Refused (409) when it is the user's only assignment
   * (a login without a role is meaningless: disable or archive the user instead), when it is the last
   * active administrator's, or when it is your own last administrator access. Revokes the target's
   * sessions; audited.
   */
  async removeRoleAssignment(
    auth: AuthContext,
    id: string,
    assignmentId: string,
    ifMatch: IfMatch,
  ) {
    const out = await this.tx(auth, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id } });
      if (!user || user.archived_at) throw problem.notFound('User not found.');
      assertIfMatch(ifMatch, user.version);
      const before = await loadGrants(trx, id);
      this.assertManageable(auth, before);
      await assertOwnerLoginUntouched(trx, auth, user.id);
      const removed = before.find((g) => g.assignmentId === assignmentId);
      if (!removed) throw problem.notFound('Role assignment not found.');
      const remaining = before.filter((g) => g.assignmentId !== assignmentId);
      if (remaining.length === 0) {
        throw problem.conflict(
          'A user needs at least one role assignment. Add another first, or disable or archive the user.',
        );
      }
      if (this.isAdmin(before) && !this.isAdmin(remaining) && user.status === 'active') {
        await this.assertAnotherAdmin(trx, id);
      }
      if (
        id === auth.userId &&
        this.grantsOrgUserManage(before) &&
        !this.grantsOrgUserManage(remaining)
      ) {
        throw problem.conflict(
          'You cannot remove your own last administrator access. Ask another administrator.',
        );
      }
      await trx.role_assignment.delete({ where: { id: assignmentId } });
      const updated = await trx.user_account.update({
        where: { id },
        data: { updated_by: auth.userId },
      });
      const after = await loadGrants(trx, id);
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeAll(
          itx,
          auth.tenantId,
          id,
          id === auth.userId ? (auth.sessionId ?? undefined) : undefined,
        ),
      );
      await this.audit.write(trx, {
        action: 'user.role_removed',
        entityType: 'user',
        entityId: id,
        before: { role_ids: before.map((g) => g.roleId) },
        after: { role_ids: after.map((g) => g.roleId) },
        meta: {
          assignment_id: assignmentId,
          role_id: removed.roleId,
          role_key: removed.roleKey,
          scope_type: removed.scopeType,
          scope_company_id: removed.scopeCompanyId,
          scope_location_id: removed.scopeLocationId,
          sessions_revoked: revoked,
        },
      });
      const personId = (await this.personIdsFor(trx, [id])).get(id) ?? null;
      return { user: updated, grants: after, personId };
    });
    return { user: userDto(out.user, out.grants, out.personId), version: out.user.version };
  }

  // ----------------------------------------------------------------------------------- invitations

  private async loadInvitedUser(trx: Tx, id: string) {
    const user = await trx.user_account.findUnique({ where: { id } });
    if (!user || user.archived_at) throw problem.notFound('User not found.');
    if (user.status !== 'invited') {
      throw problem.conflict('This user has no pending invitation (already active or disabled).');
    }
    return user;
  }

  async resendInvitation(auth: AuthContext, id: string): Promise<void> {
    await this.tx(auth, async (trx) => {
      const user = await this.loadInvitedUser(trx, id);
      const previous = await trx.invitation.findFirst({
        where: { user_id: id, status: { in: ['pending', 'expired'] } },
        orderBy: { created_at: 'desc' },
        include: { role: { select: { name: true } } },
      });
      if (!previous) throw problem.conflict('This user has no pending or expired invitation.');
      // The old link dies; a fresh single-use token with a new expiry replaces it.
      await trx.invitation.update({ where: { id: previous.id }, data: { status: 'revoked' } });
      await this.identity.tx((itx) =>
        itx.invitation_token.deleteMany({ where: { invitation_id: previous.id } }),
      );
      const issued = await this.issueInvitation(trx, auth, id, previous.role_id);
      const tenant = await trx.tenant.findUniqueOrThrow({
        where: { id: auth.tenantId },
        select: { name: true },
      });
      await this.audit.write(trx, {
        action: 'invitation.resent',
        entityType: 'user',
        entityId: id,
        meta: { invitation_id: issued.invitationId, replaced: previous.id },
      });
      // Inside the tenant transaction (ADR 0004): the mail exists iff the new token does.
      await this.mailer.invitation({
        to: user.email,
        displayName: user.display_name,
        tenantName: tenant.name,
        roleName: previous.role.name,
        token: issued.token,
        expiresAt: issued.expiresAt,
        invitedBy: auth.user.displayName,
      });
    });
  }

  async revokeInvitation(auth: AuthContext, id: string): Promise<void> {
    await this.tx(auth, async (trx) => {
      const user = await this.loadInvitedUser(trx, id);
      const invitations = await trx.invitation.findMany({
        where: { user_id: id, status: { in: ['pending', 'expired'] } },
        select: { id: true },
      });
      if (invitations.length === 0)
        throw problem.conflict('This user has no pending or expired invitation.');
      const ids = invitations.map((i) => i.id);
      await trx.invitation.updateMany({ where: { id: { in: ids } }, data: { status: 'revoked' } });
      // The account was never activated: archive it (and free its address), like archiveUser.
      await trx.user_account.update({
        where: { id },
        data: { status: 'disabled', archived_at: new Date(), updated_by: auth.userId },
      });
      await this.identity.tx(async (itx) => {
        await itx.invitation_token.deleteMany({ where: { invitation_id: { in: ids } } });
        await itx.login_identity.deleteMany({ where: { user_id: id } });
      });
      await this.audit.write(trx, {
        action: 'invitation.revoked',
        entityType: 'user',
        entityId: id,
        before: { email: user.email, status: 'invited' },
      });
    });
  }

  // -------------------------------------------------------------------------- admin: MFA and sessions

  private async loadManageable(trx: Tx, auth: AuthContext, id: string) {
    const user = await trx.user_account.findUnique({ where: { id } });
    if (!user) throw problem.notFound('User not found.');
    this.assertManageable(auth, await loadGrants(trx, id));
    return user;
  }

  async resetMfa(auth: AuthContext, id: string): Promise<void> {
    await this.tx(auth, async (trx) => {
      const user = await this.loadManageable(trx, auth, id);
      if (id === auth.userId) {
        throw problem.conflict('You cannot reset your own MFA this way. Use DELETE /v1/auth/mfa.');
      }
      await assertOwnerLoginUntouched(trx, auth, user.id);
      // Sessions end first (fail closed); the factor goes last, after the flag and the audit row (ED-61).
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeAll(itx, auth.tenantId, id),
      );
      await this.mfa.setEnabled(trx, id, false);
      await this.audit.write(trx, {
        action: 'auth.mfa.reset',
        entityType: 'user',
        entityId: id,
        meta: { by: auth.userId, email: user.email, sessions_revoked: revoked },
      });
      await this.identity.tx((itx) => this.mfa.removeAll(itx, id));
    });
  }

  async listUserSessions(auth: AuthContext, id: string): Promise<{ data: SessionInfoDto[] }> {
    return this.tx(auth, async (trx) => {
      await this.loadManageable(trx, auth, id);
      const rows = await this.identity.tx((itx) =>
        this.sessions.listActive(itx, auth.tenantId, id),
      );
      return { data: rows.map((r) => sessionInfoDto(r, null)) };
    });
  }

  async revokeUserSession(auth: AuthContext, id: string, sessionId: string): Promise<void> {
    await this.tx(auth, async (trx) => {
      await this.loadManageable(trx, auth, id);
      const revoked = await this.identity.tx((itx) =>
        this.sessions.revokeOne(itx, auth.tenantId, id, sessionId),
      );
      if (!revoked) {
        throw problem.notFound('Session not found.');
      }
      await this.audit.write(trx, {
        action: 'session.revoked',
        entityType: 'session',
        entityId: sessionId,
        meta: { user_id: id, by: auth.userId },
      });
    });
  }
}
