import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from '../ids/uuidv7.js';
import { type ListQuery, type ListSpec, listPage, problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { IdentityDb } from '../identity/index.js';
import {
  afterTenantCommit,
  asBytes,
  TenancyService,
  type Prisma,
  type Tx,
} from '../tenancy/index.js';
import { loadGrants } from './access-data.js';
import type { AuthContext } from './auth-context.js';
import { PERMISSIONS } from './permissions.js';
import { PolicyService, permits } from './policy.service.js';

const PREFIX_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Usable (not revoked, not expired) keys an organisation may hold at once (ED-75). */
export const MAX_USABLE_KEYS = 50;

/**
 * Permissions a key may never hold (ED-75): `apikey:manage`, so a leaked key cannot mint further keys that would
 * outlive its own revocation. Managing keys needs a person at the screen.
 */
export const KEY_FORBIDDEN_SCOPES: readonly string[] = ['apikey:manage'];

export const API_KEY_STATUSES = ['active', 'expired', 'revoked', 'disabled'] as const;
export type ApiKeyStatus = (typeof API_KEY_STATUSES)[number];
/** The list's `status` filter. */
export const API_KEY_FILTERS = ['active', 'expired', 'revoked'] as const;
export type ApiKeyFilter = (typeof API_KEY_FILTERS)[number];

export const apiKeyListSpec: ListSpec = {
  sortable: { created_at: { kind: 'date' } },
  defaultSort: '-created_at',
};

type KeyRow = Awaited<ReturnType<Tx['api_key']['findFirstOrThrow']>>;

interface Owner {
  id: string;
  display_name: string;
  email: string;
  active: boolean;
  /** What the owner holds today (the key's scopes are cut down to it on every request). */
  permissions: readonly string[];
}

/**
 * The status shown for a key (ED-75): `revoked` and `expired` are final; `disabled` = the owner was deactivated or
 * archived (the key answers 401 until the owner is active again); `active` otherwise.
 */
export function keyStatus(
  k: { revoked_at: Date | null; expires_at: Date | null },
  ownerActive: boolean,
  now = Date.now(),
): ApiKeyStatus {
  if (k.revoked_at) return 'revoked';
  if (k.expires_at && k.expires_at.getTime() <= now) return 'expired';
  return ownerActive ? 'active' : 'disabled';
}

/**
 * Scoped API keys (bearer `<prefix>.<secret>`; contract tag Access; M1-AUTH-06, M5-API-01, ED-75). The secret is
 * shown once; the tenant row (`app.api_key`) keeps prefix, scopes, expiry, revocation and last use,
 * `identity.api_key_lookup` keeps the SHA-256 of the secret for the pre-tenant lookup. A key can never exceed its
 * owner (the person who created it): its scopes must be held by the owner when it is made, and are cut down to what
 * the owner holds at every request (a permission the owner lost stops working for the key; a deactivated or
 * archived owner disables it). The lookup row lives on the sign-in pool (M4-DB-01, ED-61): written once the key row
 * committed (its foreign key points at it), and deleted after a revocation, which `app.api_key.revoked_at` already
 * enforces on every request.
 */
@Injectable()
export class ApiKeysService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly policy: PolicyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  /** The owners of these keys with what they hold today (one query for the people, one per owner for grants). */
  private async owners(trx: Tx, keys: readonly KeyRow[]): Promise<Map<string, Owner>> {
    const ids = [...new Set(keys.map((k) => k.created_by).filter((v): v is string => !!v))];
    if (ids.length === 0) return new Map();
    const users = await trx.user_account.findMany({
      where: { id: { in: ids } },
      select: { id: true, display_name: true, email: true, status: true, archived_at: true },
    });
    const out = new Map<string, Owner>();
    for (const u of users) {
      const grants = await loadGrants(trx, u.id);
      out.set(u.id, {
        id: u.id,
        display_name: u.display_name,
        email: u.email,
        active: u.status === 'active' && !u.archived_at,
        permissions: this.policy.effectivePermissions({ grants }),
      });
    }
    return out;
  }

  private dto(k: KeyRow, owners: Map<string, Owner>) {
    const owner = k.created_by ? owners.get(k.created_by) : undefined;
    return {
      id: k.id,
      name: k.name,
      key_prefix: k.key_prefix,
      scopes: k.scopes,
      status: keyStatus(k, owner?.active ?? false),
      // scopes the owner no longer holds: they answer 403 for the key until the owner holds them again
      missing_scopes: owner ? k.scopes.filter((s) => !permits(owner.permissions, s)) : k.scopes,
      owner: owner ? { id: owner.id, display_name: owner.display_name, email: owner.email } : null,
      expires_at: k.expires_at?.toISOString() ?? null,
      last_used_at: k.last_used_at?.toISOString() ?? null,
      last_used_ip: k.last_used_ip ?? null,
      revoked_at: k.revoked_at?.toISOString() ?? null,
      created_at: k.created_at.toISOString(),
      created_by: k.created_by,
    };
  }

  /** `active` = usable (neither revoked nor expired; a `disabled` key is listed there too, with its status). */
  private statusWhere(status: ApiKeyFilter | undefined): Prisma.api_keyWhereInput {
    const now = new Date();
    switch (status) {
      case 'revoked':
        return { revoked_at: { not: null } };
      case 'expired':
        return { revoked_at: null, expires_at: { lte: now } };
      case 'active':
        return { revoked_at: null, OR: [{ expires_at: null }, { expires_at: { gt: now } }] };
      default:
        return {};
    }
  }

  list(auth: AuthContext, query: ListQuery & { status?: ApiKeyFilter }) {
    return this.tx(auth, async (trx) => {
      const base = this.statusWhere(query.status);
      const page = await listPage({
        query,
        spec: apiKeyListSpec,
        filters: { status: query.status ?? null },
        fetch: ({ take, orderBy, where }) =>
          trx.api_key.findMany({
            where: { AND: [base, (where ?? {}) as Prisma.api_keyWhereInput] },
            orderBy: orderBy as Prisma.api_keyOrderByWithRelationInput[],
            take,
          }) as Promise<Array<Record<string, unknown> & KeyRow>>,
        count: () => trx.api_key.count({ where: base }),
      });
      const owners = await this.owners(trx, page.data);
      return { data: page.data.map((k) => this.dto(k, owners)), page: page.page };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const key = await trx.api_key.findUnique({ where: { id } });
      if (!key) throw problem.notFound('API key not found.');
      return this.dto(key, await this.owners(trx, [key]));
    });
  }

  async create(
    auth: AuthContext,
    body: { name: string; scopes: string[]; expires_at?: string | null },
  ) {
    const known = new Set<string>(PERMISSIONS);
    const errors = body.scopes.flatMap((s, i) =>
      !known.has(s)
        ? [
            {
              pointer: `/scopes/${i}`,
              message: `"${s}" is not a permission. List each permission (no wildcards).`,
              code: 'invalid',
            },
          ]
        : KEY_FORBIDDEN_SCOPES.includes(s)
          ? [
              {
                pointer: `/scopes/${i}`,
                message: `An API key cannot hold "${s}".`,
                code: 'not-allowed',
              },
            ]
          : [],
    );
    if (errors.length > 0) throw problem.validation(errors);
    const scopes = [...new Set(body.scopes)].sort();
    const mine = this.policy.effectivePermissions({
      grants: auth.grants,
      keyScopes: auth.apiKeyScopes,
    });
    const excess = scopes.filter((s) => !permits(mine, s));
    if (excess.length > 0) {
      throw problem.forbidden(
        `A key cannot exceed your own permissions (not held: ${excess.join(', ')}).`,
      );
    }
    const expiresAt = body.expires_at ? new Date(body.expires_at) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw problem.validation([
        { pointer: '/expires_at', message: 'Must be in the future.', code: 'invalid' },
      ]);
    }

    const prefix = Array.from(
      randomBytes(12),
      (b) => PREFIX_ALPHABET[b % PREFIX_ALPHABET.length],
    ).join('');
    const secret = randomBytes(32).toString('base64url');
    const id = uuidv7();
    const row = await this.tx(auth, async (trx) => {
      const now = new Date();
      const usable = await trx.api_key.count({
        where: { revoked_at: null, OR: [{ expires_at: null }, { expires_at: { gt: now } }] },
      });
      if (usable >= MAX_USABLE_KEYS) {
        throw problem.conflict(
          `The organisation has ${MAX_USABLE_KEYS} API keys in use already. Revoke one you no longer need first.`,
        );
      }
      const created = await trx.api_key.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          name: body.name,
          key_prefix: prefix,
          scopes,
          expires_at: expiresAt,
          created_by: auth.userId,
        },
      });
      const tenantId = auth.tenantId;
      afterTenantCommit(() =>
        this.identity.tx((itx) =>
          itx.api_key_lookup.create({
            data: {
              key_prefix: prefix,
              key_hash: asBytes(createHash('sha256').update(secret).digest()),
              tenant_id: tenantId,
              api_key_id: id,
            },
          }),
        ),
      );
      await this.audit.write(trx, {
        action: 'api_key.created',
        entityType: 'api_key',
        entityId: id,
        after: {
          name: body.name,
          key_prefix: prefix,
          scopes,
          expires_at: expiresAt?.toISOString() ?? null,
        },
      });
      return { created, owners: await this.owners(trx, [created]) };
    });
    return { ...this.dto(row.created, row.owners), secret: `${prefix}.${secret}` };
  }

  async revoke(auth: AuthContext, id: string): Promise<void> {
    await this.tx(auth, async (trx) => {
      const key = await trx.api_key.findUnique({ where: { id } });
      if (!key) throw problem.notFound('API key not found.');
      if (key.revoked_at) throw problem.conflict('The API key is already revoked.');
      await trx.api_key.update({ where: { id }, data: { revoked_at: new Date() } });
      await this.audit.write(trx, {
        action: 'api_key.revoked',
        entityType: 'api_key',
        entityId: id,
        before: { name: key.name, key_prefix: key.key_prefix },
      });
      await this.identity.tx((itx) => itx.api_key_lookup.deleteMany({ where: { api_key_id: id } }));
    });
  }
}
