import type { ClientInfo } from '../auth/index.js';
import type { AppConfig } from '../config/env.js';
import { ApiProblem, assertIfMatch, type IfMatch, problem } from '../platform/index.js';
import type { SecretBox } from '../ports/index.js';
import {
  openSettingSecrets,
  type ServiceSettings,
  type SettingSecrets,
  type SettingSection,
} from '../service-settings/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import type { OperatorAuditAction } from './operator-actions.js';
import type { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { type OperatorDb, operatorTx } from './operator-db.js';
import type { CodeAction, OperatorPaymentsService } from './operator-payments.service.js';

export type Hints = Record<string, string | null>;

export interface SettingRow {
  active: boolean;
  settings: Record<string, unknown>;
  secret_ciphertext: Uint8Array | null;
  secret_hints: Hints;
  draft_settings: Record<string, unknown> | null;
  draft_secret_ciphertext: Uint8Array | null;
  draft_secret_hints: Hints;
  draft_tested_at: Date | null;
  draft_test_ok: boolean | null;
  draft_test_error: string | null;
  draft_test_steps: Record<string, unknown> | null;
  version: number;
  updated_at: Date;
  updated_by: string | null;
}

/** A tab as answered, with the version for its `ETag`. */
export interface Versioned<T> {
  version: number;
  body: T;
}

/** Who makes a change, and the version they saw. */
export interface Change {
  ifMatch: IfMatch;
  operator: OperatorContext;
  client: ClientInfo;
}

/**
 * The last 4 characters of a stored secret, so the operator can tell which one it is; null (only "set") for a short
 * one, of which 4 characters would give too much away.
 */
export const secretHint = (secret: string): string | null =>
  secret.length >= 12 ? secret.slice(-4) : null;

export const secretDto = (hints: Hints, name: string) => ({
  set: name in hints,
  last4: hints[name] ?? null,
});

export const notReady = (detail: string) => new ApiProblem({ code: 'settings-not-ready', detail });
export const changedMeanwhile = () =>
  problem.preconditionFailed('The settings have changed meanwhile. Re-read them and retry.');

/** What every tab of the console's Settings shares: its row, and how a change of it is made (ED-101). */
export abstract class SettingsTab {
  constructor(
    protected readonly db: OperatorDb,
    protected readonly box: SecretBox,
    protected readonly config: AppConfig,
    protected readonly payments: OperatorPaymentsService,
    protected readonly audit: OperatorAuditService,
    protected readonly inForce: ServiceSettings,
  ) {}

  protected async row(trx: Tx, section: SettingSection, lock = false): Promise<SettingRow> {
    const [row] = await trx.$queryRaw<SettingRow[]>`
      select active, settings, secret_ciphertext, secret_hints, draft_settings, draft_secret_ciphertext,
             draft_secret_hints, draft_tested_at, draft_test_ok, draft_test_error, draft_test_steps,
             version, updated_at, updated_by
        from identity.service_setting where section = ${section}
        ${lock ? Prisma.sql`for update` : Prisma.empty}`;
    if (!row) throw new Error(`identity.service_setting has no row ${section}`);
    return row;
  }

  protected read(section: SettingSection): Promise<SettingRow> {
    return operatorTx(this.db, (trx) => this.row(trx, section));
  }

  /**
   * One change of a tab the caller read as `seen`: the version is checked before the code is asked (a code works
   * once), and again on the locked row before `apply` writes. The change, its audit entry and the new version commit
   * together; then this process applies it. `before`: a check that takes time, after the code (which is valid for
   * half a minute only) and before anything is written.
   */
  protected async change(
    section: SettingSection,
    action: CodeAction & OperatorAuditAction,
    seen: SettingRow,
    by: Change & { code: string },
    detail: Record<string, unknown>,
    apply: (trx: Tx) => Promise<unknown>,
    before?: () => Promise<void>,
  ): Promise<void> {
    assertIfMatch(by.ifMatch, seen.version);
    await this.payments.assertCode(by.operator, by.code, action, by.client, null);
    await before?.();
    await operatorTx(this.db, async (trx) => {
      if ((await this.row(trx, section, true)).version !== seen.version) throw changedMeanwhile();
      await apply(trx);
      await trx.$executeRaw`
        update identity.service_setting
           set version = version + 1, updated_at = now(), updated_by = ${by.operator.email}
         where section = ${section}`;
      await this.record(trx, action, by, detail);
    });
    await this.inForce.refresh();
  }

  protected async record(
    trx: Tx,
    action: OperatorAuditAction,
    by: Change,
    detail: Record<string, unknown>,
    outcome: 'succeeded' | 'failed' = 'succeeded',
  ): Promise<void> {
    await this.audit.record(
      {
        action,
        outcome,
        operatorId: by.operator.operatorId,
        subject: null,
        tenantId: null,
        client: { ip: by.client.ip, userAgent: by.client.userAgent },
        detail,
      },
      trx,
    );
  }

  /** The stored secrets of a row, to keep the ones not typed again. A change of the master key loses them: `{}`. */
  protected async open(
    section: SettingSection,
    ciphertext: Uint8Array | null,
    draft = false,
  ): Promise<SettingSecrets> {
    if (!ciphertext) return {};
    return openSettingSecrets(this.box, section, ciphertext, draft).catch(() => ({}));
  }
}
