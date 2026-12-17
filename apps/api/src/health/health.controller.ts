import { Controller, Get, Inject, Logger, Res } from '@nestjs/common';
import type { CapabilitiesResponse, HealthResponse, VersionResponse } from '@assettracker/schemas';
import type { FastifyReply } from 'fastify';
import { Public } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { loadMigrations } from '../db/migrator.js';
import { IdentityDb } from '../identity/index.js';
import { TenancyService } from '../tenancy/index.js';
import { getVersionInfo } from '../version.js';

/** `GET /readyz` body. */
export interface ReadyResponse {
  status: 'ready' | 'not_ready';
  checks: {
    db: { status: 'ok' | 'error'; error?: string };
    /** The sign-in pool (role app_identity, M4-DB-01): api role only. */
    identity_db?: { status: 'ok' | 'error'; error?: string };
    migrations: {
      status: 'ok' | 'error';
      applied?: number;
      expected?: number;
      pending?: string[];
      error?: string;
    };
  };
}

/**
 * What a public probe shows for a failed dependency. The real error (host names, role names, driver messages) is
 * logged, never answered: these routes are public (AUDIT B.117). The internal ops port's `/status` has the details.
 */
export const PUBLIC_DEPENDENCY_ERROR = 'unavailable';

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Orchestrator and load-balancer probes: no credential, never behind the auth guard. */
@Public()
@Controller()
export class HealthController {
  private expectedMigrations?: Promise<string[]>;
  private readonly logger = new Logger('Health');

  constructor(
    private readonly db: TenancyService,
    private readonly identity: IdentityDb,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Liveness for the orchestrator: the process is up and the event loop answers. No dependencies. */
  @Get('healthz')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness: the database answers AND every migration shipped with this build has been applied
   * (a new image started before `migrate` finished must not receive traffic), and on the api the sign-in
   * pool answers too (a role missing from PgBouncer's user list would otherwise only show at the first
   * sign-in). 503 when not ready.
   */
  @Get('readyz')
  async ready(
    @Res({ passthrough: true }) reply?: Pick<FastifyReply, 'status'>,
  ): Promise<ReadyResponse> {
    const body: ReadyResponse = {
      status: 'ready',
      checks: { db: { status: 'ok' }, migrations: { status: 'ok' } },
    };
    try {
      const [applied, expected] = await Promise.all([this.db.appliedMigrations(), this.expected()]);
      const appliedSet = new Set(applied);
      const pending = expected.filter((id) => !appliedSet.has(id));
      body.checks.migrations = {
        status: pending.length === 0 ? 'ok' : 'error',
        applied: applied.length,
        expected: expected.length,
        ...(pending.length ? { pending } : {}),
      };
      if (pending.length) body.status = 'not_ready';
    } catch (err) {
      this.logger.error(`readyz: database: ${errorText(err)}`);
      const error = PUBLIC_DEPENDENCY_ERROR;
      body.checks.db = { status: 'error', error };
      body.checks.migrations = { status: 'error', error: 'not checked: database unavailable' };
      body.status = 'not_ready';
    }
    if (this.identity.enabled) {
      try {
        await this.identity.ping();
        body.checks.identity_db = { status: 'ok' };
      } catch (err) {
        this.logger.error(`readyz: sign-in database: ${errorText(err)}`);
        body.checks.identity_db = { status: 'error', error: PUBLIC_DEPENDENCY_ERROR };
        body.status = 'not_ready';
      }
    }
    if (body.status !== 'ready') void reply?.status(503);
    return body;
  }

  /** Liveness plus a DB round trip (through PgBouncer when DATABASE_URL points at it). */
  @Get('health')
  async health(
    @Res({ passthrough: true }) reply?: Pick<FastifyReply, 'status'>,
  ): Promise<HealthResponse> {
    const uptimeSeconds = Math.round(process.uptime() * 100) / 100;
    try {
      const { latencyMs } = await this.db.ping();
      return { status: 'ok', checks: { db: { status: 'ok', latencyMs } }, uptimeSeconds };
    } catch (err) {
      // 503 with the same JSON shape so load balancers fail the target; the reason is in the log only.
      this.logger.error(`health: database: ${errorText(err)}`);
      void reply?.status(503);
      return {
        status: 'degraded',
        checks: { db: { status: 'error', error: PUBLIC_DEPENDENCY_ERROR } },
        uptimeSeconds,
      };
    }
  }

  @Get('version')
  version(): VersionResponse {
    return getVersionInfo(this.config);
  }

  /**
   * What a client needs before it stores this server (M3-MOB-03, ED-44): the product, the API version,
   * the oldest app version served and how the mobile sign-in works. No credential, no tenant data.
   */
  @Get('capabilities')
  capabilities(): CapabilitiesResponse {
    return {
      product: 'assettracker',
      api_version: 'v1',
      server_version: getVersionInfo(this.config).version,
      mobile: {
        min_app_version: this.config.MOBILE_MIN_APP_VERSION,
        latest_app_version: this.config.MOBILE_LATEST_APP_VERSION ?? null,
        client_id: this.config.MOBILE_CLIENT_ID,
        redirect_uris: this.config.MOBILE_REDIRECT_URIS.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        pkce_methods: ['S256'],
        grant_types: ['authorization_code', 'refresh_token'],
        sign_in_methods: ['password'],
        mfa_methods: ['totp', 'recovery_code'],
        access_token_ttl_seconds: this.config.MOBILE_ACCESS_TOKEN_MINUTES * 60,
      },
    };
  }

  private expected(): Promise<string[]> {
    this.expectedMigrations ??= loadMigrations().then((all) => all.map((m) => m.id));
    return this.expectedMigrations;
  }
}
