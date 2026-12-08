import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { OutboundPolicy } from '../outbound/index.js';
import {
  type IfMatch,
  type ListSpec,
  type Page,
  assertIfMatch,
  listPage,
  problem,
} from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type OutboxPublisher,
  type SecretBox,
} from '../ports/index.js';
import { RegistryBase, stalePrecondition } from '../registry/index.js';
import { TenancyService, asBytes, isUniqueViolation, type Tx } from '../tenancy/index.js';
import type { ConnectionCreate, ConnectionUpdate, PageQuery, SnipeTest } from './schemas.js';
import { SnipeItClient, SnipeItError, normaliseBaseUrl } from './snipeit/client.js';
import { type Estimate, estimate } from './snipeit/objects.js';

type ConnectionRow = NonNullable<Awaited<ReturnType<Tx['integration_connection']['findUnique']>>>;

/** The context a credential is encrypted under: the organisation and the connection (ED-71). */
export const credentialContext = (tenantId: string, connectionId: string): string =>
  `integration-credential:${tenantId}:${connectionId}`;

/** Schema `IntegrationConnection`: never the credential. */
export function connectionDto(r: ConnectionRow): Record<string, unknown> {
  return {
    id: r.id,
    provider: r.provider,
    label: r.label,
    base_url: r.base_url,
    has_credential: r.credential_secret !== null && r.credential_secret.length > 0,
    saved: r.saved,
    rate_per_minute: r.rate_per_minute,
    page_size: r.page_size,
    last_tested_at: r.last_tested_at ? r.last_tested_at.toISOString() : null,
    last_test_ok: r.last_test_ok,
    last_test_detail: r.last_test_detail,
    created_by: r.created_by,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

/** What the audit trail records of a connection: never the credential. */
const auditView = (r: ConnectionRow) => ({
  provider: r.provider,
  label: r.label,
  base_url: r.base_url,
  saved: r.saved,
  rate_per_minute: r.rate_per_minute,
  page_size: r.page_size,
});

export interface TestResult {
  ok: boolean;
  kind: string | null;
  message: string;
  assets_total: number | null;
  estimate: Estimate | null;
}

const SPEC: ListSpec = { sortable: { created_at: { kind: 'date' } }, defaultSort: '-created_at' };

/**
 * Integration connections (M5-SNIPE-05, ED-71): an outside system's address and credential. The credential is
 * envelope-encrypted (SECRET_BOX, bound to the organisation and the connection), stored with the id of the master
 * key that wrapped it, and NEVER returned or logged: answers say `has_credential`. Saved connections are the
 * admin's explicit opt-in; a run's one-off connection is created by the run and deleted when it ends.
 */
@Injectable()
export class ConnectionsService extends RegistryBase {
  readonly policy: OutboundPolicy;

  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super(tenancy, audit, outbox);
    this.policy = new OutboundPolicy(config.OUTBOUND_PRIVATE_ALLOWLIST);
  }

  // ------------------------------------------------------------------------------------ credential

  private async encrypt(tenantId: string, id: string, token: string) {
    const ct = await this.secretBox.encrypt(
      Buffer.from(token, 'utf8'),
      credentialContext(tenantId, id),
    );
    const inspect = (this.secretBox as { inspect?: (c: Uint8Array) => { keyId: string } }).inspect;
    const keyId = inspect ? inspect.call(this.secretBox, ct).keyId : 'mk';
    return { credential_secret: asBytes(ct), key_id: keyId.slice(0, 64) || 'mk' };
  }

  /** The credential in clear, for the worker's client only (never in an answer, a log or an audit row). */
  async credentialOf(
    tenantId: string,
    row: { id: string; credential_secret: Uint8Array },
  ): Promise<string> {
    const plain = await this.secretBox.decrypt(
      new Uint8Array(row.credential_secret),
      credentialContext(tenantId, row.id),
    );
    return Buffer.from(plain).toString('utf8');
  }

  /** A client for a connection row (the worker) or for inline values (a test). */
  client(opts: {
    baseUrl: string;
    token: string;
    ratePerMinute: number;
    pageSize: number;
    notBefore?: Date | null;
  }): SnipeItClient {
    return new SnipeItClient({
      ...opts,
      policy: this.policy,
      timeoutMs: this.config.OUTBOUND_TIMEOUT_MS,
    });
  }

  // ------------------------------------------------------------------------------------------ reads

  async list(auth: AuthContext, query: PageQuery): Promise<Page<Record<string, unknown>>> {
    return this.tx(auth, async (trx) => {
      const filter = { saved: true };
      const page = await listPage({
        query: {
          limit: query.limit,
          include_total: false,
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
        spec: SPEC,
        filters: {},
        fetch: ({ take, orderBy, where }) =>
          trx.integration_connection.findMany({
            where: where ? { AND: [filter, where] } : filter,
            orderBy,
            take,
          }) as unknown as Promise<Array<ConnectionRow & Record<string, unknown>>>,
      });
      return { data: page.data.map(connectionDto), page: page.page };
    });
  }

  async get(
    auth: AuthContext,
    id: string,
  ): Promise<{ data: Record<string, unknown>; version: number }> {
    return this.tx(auth, async (trx) => {
      const row = await trx.integration_connection.findUnique({ where: { id } });
      if (!row || !row.saved) throw problem.notFound('Connection not found.');
      return { data: connectionDto(row), version: row.version };
    });
  }

  // ------------------------------------------------------------------------------------------ writes

  /** Creates a connection in the caller's transaction (a saved one, or a run's one-off one). */
  async insert(
    trx: Tx,
    auth: AuthContext,
    body: {
      label: string;
      base_url: string;
      token: string;
      rate_per_minute: number;
      page_size: number;
    },
    saved: boolean,
  ): Promise<ConnectionRow> {
    const baseUrl = this.checkUrl(body.base_url);
    const id = uuidv7();
    const secret = await this.encrypt(auth.tenantId, id, body.token);
    let row: ConnectionRow;
    try {
      row = await trx.integration_connection.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          provider: 'snipeit',
          label: body.label,
          base_url: baseUrl,
          ...secret,
          saved,
          rate_per_minute: body.rate_per_minute,
          page_size: body.page_size,
          created_by: auth.userId,
          updated_by: auth.userId,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw problem.validation([
          {
            pointer: '/label',
            message: 'A saved connection with this name exists already.',
            code: 'duplicate',
          },
        ]);
      throw err;
    }
    await this.audit.write(trx, {
      action: 'integration_connection.created',
      entityType: 'integration_connection',
      entityId: id,
      after: auditView(row),
    });
    return row;
  }

  private checkUrl(text: string): string {
    try {
      return normaliseBaseUrl(text);
    } catch (err) {
      throw problem.validation([
        {
          pointer: '/base_url',
          message: err instanceof SnipeItError ? err.message : 'This is not a valid address.',
          code: 'invalid',
        },
      ]);
    }
  }

  async create(
    auth: AuthContext,
    body: ConnectionCreate,
  ): Promise<{ data: Record<string, unknown>; version: number }> {
    return this.tx(auth, async (trx) => {
      const row = await this.insert(trx, auth, body, true);
      return { data: connectionDto(row), version: row.version };
    });
  }

  async update(
    auth: AuthContext,
    id: string,
    ifMatch: IfMatch,
    body: ConnectionUpdate,
  ): Promise<{ data: Record<string, unknown>; version: number }> {
    return this.tx(auth, async (trx) => {
      const row = await trx.integration_connection.findUnique({ where: { id } });
      if (!row || !row.saved) throw problem.notFound('Connection not found.');
      assertIfMatch(ifMatch, row.version);
      const changes: Record<string, unknown> = {};
      if (body.label !== undefined && body.label !== row.label) changes.label = body.label;
      if (body.rate_per_minute !== undefined) changes.rate_per_minute = body.rate_per_minute;
      if (body.page_size !== undefined) changes.page_size = body.page_size;
      if (body.base_url !== undefined) {
        const url = this.checkUrl(body.base_url);
        if (url !== row.base_url) {
          // the stored token is never sent to another address
          if (body.token === undefined)
            throw problem.validation([
              {
                pointer: '/token',
                message: 'A new address needs the token for that address in the same request.',
                code: 'required',
              },
            ]);
          changes.base_url = url;
        }
      }
      if (body.token !== undefined) {
        Object.assign(changes, await this.encrypt(auth.tenantId, id, body.token));
        changes.last_tested_at = null;
        changes.last_test_ok = null;
        changes.last_test_detail = null;
      }
      if (Object.keys(changes).length === 0)
        return { data: connectionDto(row), version: row.version };
      let result;
      try {
        result = await trx.integration_connection.updateMany({
          where: { id, version: row.version },
          data: { ...changes, updated_by: auth.userId },
        });
      } catch (err) {
        if (isUniqueViolation(err))
          throw problem.validation([
            {
              pointer: '/label',
              message: 'A saved connection with this name exists already.',
              code: 'duplicate',
            },
          ]);
        throw err;
      }
      if (result.count === 0)
        return stalePrecondition(
          () => trx.integration_connection.findUnique({ where: { id } }),
          'Connection',
        );
      const updated = (await trx.integration_connection.findUnique({ where: { id } }))!;
      await this.audit.write(trx, {
        action: 'integration_connection.updated',
        entityType: 'integration_connection',
        entityId: id,
        before: auditView(row),
        after: auditView(updated),
        meta: { token_changed: body.token !== undefined },
      });
      return { data: connectionDto(updated), version: updated.version };
    });
  }

  async delete(auth: AuthContext, id: string, ifMatch: IfMatch): Promise<void> {
    return this.tx(auth, async (trx) => {
      const row = await trx.integration_connection.findUnique({ where: { id } });
      if (!row || !row.saved) throw problem.notFound('Connection not found.');
      assertIfMatch(ifMatch, row.version);
      await this.remove(trx, row, 'deleted');
    });
  }

  /** Deletes a connection and its credential (a saved one on request; a one-off one when its run ends). */
  async remove(
    trx: Tx,
    row: Pick<ConnectionRow, 'id' | 'label' | 'base_url' | 'saved'>,
    verb: 'deleted' | 'purged',
  ): Promise<void> {
    await trx.integration_connection.deleteMany({ where: { id: row.id } });
    await this.audit.write(trx, {
      action: `integration_connection.${verb}`,
      entityType: 'integration_connection',
      entityId: row.id,
      before: { label: row.label, base_url: row.base_url, saved: row.saved },
    });
  }

  // ------------------------------------------------------------------------------------------- tests

  /** Tests address and token: one request for one asset. Never throws for a failed test. */
  async probe(opts: {
    baseUrl: string;
    token: string;
    ratePerMinute: number;
    pageSize: number;
  }): Promise<TestResult> {
    try {
      const client = this.client(opts);
      const { assetsTotal } = await client.test();
      return {
        ok: true,
        kind: null,
        message: `Connected. Snipe-IT has ${assetsTotal} asset${assetsTotal === 1 ? '' : 's'} this token can read.`,
        assets_total: assetsTotal,
        estimate: estimate({ assets: assetsTotal }, opts.ratePerMinute, opts.pageSize, false),
      };
    } catch (err) {
      if (err instanceof SnipeItError) {
        return {
          ok: false,
          kind: err.kind,
          message:
            err.kind === 'throttled'
              ? 'Snipe-IT asked us to slow down. Wait a minute and test again.'
              : err.message,
          assets_total: null,
          estimate: null,
        };
      }
      throw err;
    }
  }

  async testInline(auth: AuthContext, body: SnipeTest): Promise<TestResult> {
    void auth;
    let baseUrl: string;
    try {
      baseUrl = normaliseBaseUrl(body.base_url);
    } catch (err) {
      return {
        ok: false,
        kind: 'invalid-url',
        message: err instanceof Error ? err.message : 'This is not a valid address.',
        assets_total: null,
        estimate: null,
      };
    }
    return this.probe({
      baseUrl,
      token: body.token,
      ratePerMinute: body.rate_per_minute,
      pageSize: body.page_size,
    });
  }

  async testSaved(auth: AuthContext, id: string): Promise<TestResult> {
    const row = await this.tx(auth, async (trx) => {
      const r = await trx.integration_connection.findUnique({ where: { id } });
      if (!r || !r.saved) throw problem.notFound('Connection not found.');
      return r;
    });
    const result = await this.probe({
      baseUrl: row.base_url,
      token: await this.credentialOf(auth.tenantId, row),
      ratePerMinute: row.rate_per_minute,
      pageSize: row.page_size,
    });
    await this.tx(auth, (trx) =>
      trx.integration_connection.updateMany({
        where: { id },
        data: {
          last_tested_at: new Date(),
          last_test_ok: result.ok,
          last_test_detail: result.message.slice(0, 500),
        },
      }),
    );
    return result;
  }
}
