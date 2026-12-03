import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { Prisma, TenancyService, type Tx } from '../tenancy/index.js';
import {
  ONBOARDING_STEPS,
  type GuideStatus,
  type OnboardingStepInput,
  type OnboardingStepKey,
  parseSteps,
} from './schemas.js';

type Row = {
  guide_status: string;
  steps: unknown;
  guide_started_at: Date | null;
  guide_completed_at: Date | null;
  guide_dismissed_at: Date | null;
  first_asset_at: Date | null;
  hundred_assets_at: Date | null;
  first_label_printed_at: Date | null;
};

const ROW_SELECT = {
  guide_status: true,
  steps: true,
  guide_started_at: true,
  guide_completed_at: true,
  guide_dismissed_at: true,
  first_asset_at: true,
  hundred_assets_at: true,
  first_label_printed_at: true,
} as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** The `Onboarding` document of the contract. */
export function onboardingDto(row: Row | null) {
  const steps = parseSteps(row?.steps);
  return {
    status: (row?.guide_status ?? 'not_offered') as GuideStatus,
    started_at: iso(row?.guide_started_at ?? null),
    completed_at: iso(row?.guide_completed_at ?? null),
    dismissed_at: iso(row?.guide_dismissed_at ?? null),
    steps: ONBOARDING_STEPS.map((key) => ({
      key,
      state: steps[key]?.state ?? ('pending' as const),
      at: steps[key]?.at ?? null,
    })),
    activation: {
      first_asset_at: iso(row?.first_asset_at ?? null),
      hundred_assets_at: iso(row?.hundred_assets_at ?? null),
      first_label_printed_at: iso(row?.first_label_printed_at ?? null),
    },
  };
}
export type OnboardingDto = ReturnType<typeof onboardingDto>;

/**
 * The first-run set-up guide of an organisation (M4-TOPS-03, ED-60): one row per organisation in
 * `app.tenant_onboarding`, shared by its administrators (whoever finishes a step finishes it for all). Every change
 * locks the row, so two administrators clicking at once never lose a step.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  async get(auth: AuthContext): Promise<OnboardingDto> {
    return this.tx(auth, async (trx) =>
      onboardingDto(
        await trx.tenant_onboarding.findUnique({
          where: { tenant_id: auth.tenantId },
          select: ROW_SELECT,
        }),
      ),
    );
  }

  /** The row, created when missing (guide `not_offered`) and locked for this transaction. */
  private async lockRow(trx: Tx, tenantId: string): Promise<Row> {
    await trx.$executeRaw`
      insert into app.tenant_onboarding (tenant_id) values (${tenantId}::uuid) on conflict (tenant_id) do nothing`;
    await trx.$queryRaw`select tenant_id from app.tenant_onboarding where tenant_id = ${tenantId}::uuid for update`;
    return trx.tenant_onboarding.findUniqueOrThrow({
      where: { tenant_id: tenantId },
      select: ROW_SELECT,
    });
  }

  /**
   * Opens the guide: status `open` (also after it was dismissed or completed: Settings > Set-up guide), and the
   * first opening is recorded as `started_at`.
   */
  async start(auth: AuthContext): Promise<OnboardingDto> {
    return this.tx(auth, async (trx) => {
      const row = await this.lockRow(trx, auth.tenantId);
      if (row.guide_status === 'open' && row.guide_started_at) return onboardingDto(row);
      const updated = await trx.tenant_onboarding.update({
        where: { tenant_id: auth.tenantId },
        data: {
          guide_status: 'open',
          ...(row.guide_started_at ? {} : { guide_started_at: new Date() }),
        },
        select: ROW_SELECT,
      });
      if (row.guide_status !== 'open') {
        await this.audit.write(trx, {
          action: 'onboarding.opened',
          entityType: 'tenant',
          entityId: auth.tenantId,
          before: { status: row.guide_status },
          after: { status: 'open' },
        });
      }
      return onboardingDto(updated);
    });
  }

  /** Hides the open guide (the dashboard card goes away); Settings > Set-up guide opens it again. */
  async dismiss(auth: AuthContext): Promise<OnboardingDto> {
    return this.tx(auth, async (trx) => {
      const row = await this.lockRow(trx, auth.tenantId);
      if (row.guide_status !== 'open') return onboardingDto(row);
      const updated = await trx.tenant_onboarding.update({
        where: { tenant_id: auth.tenantId },
        data: {
          guide_status: 'dismissed',
          ...(row.guide_dismissed_at ? {} : { guide_dismissed_at: new Date() }),
        },
        select: ROW_SELECT,
      });
      await this.audit.write(trx, {
        action: 'onboarding.dismissed',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before: { status: 'open' },
        after: { status: 'dismissed' },
      });
      return onboardingDto(updated);
    });
  }

  /**
   * Marks one step done or skipped (or back to pending). When no step is left, the guide is `completed` (the first
   * completion is kept as `completed_at`); a step put back on the list reopens a completed guide.
   */
  async setStep(
    auth: AuthContext,
    key: OnboardingStepKey,
    input: OnboardingStepInput,
  ): Promise<OnboardingDto> {
    return this.tx(auth, async (trx) => {
      const row = await this.lockRow(trx, auth.tenantId);
      const steps = parseSteps(row.steps);
      const previous = steps[key]?.state ?? 'pending';
      if (previous === input.state) return onboardingDto(row);
      if (input.state === 'pending') delete steps[key];
      else steps[key] = { state: input.state, at: new Date().toISOString() };

      const finished = ONBOARDING_STEPS.every((k) => steps[k]);
      let status = row.guide_status as GuideStatus;
      if (finished) status = 'completed';
      else if (status === 'completed') status = 'open';
      const now = new Date();
      const updated = await trx.tenant_onboarding.update({
        where: { tenant_id: auth.tenantId },
        data: {
          steps: steps as Prisma.InputJsonObject,
          guide_status: status,
          ...(row.guide_started_at ? {} : { guide_started_at: now }),
          ...(finished && !row.guide_completed_at ? { guide_completed_at: now } : {}),
        },
        select: ROW_SELECT,
      });
      await this.audit.write(trx, {
        action: 'onboarding.step_updated',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before: { step: key, state: previous, status: row.guide_status },
        after: { step: key, state: input.state, status },
      });
      return onboardingDto(updated);
    });
  }
}

/**
 * bootstrapTenant's half (inside its transaction, new organisations only): the guide is offered (`open`) unless the
 * caller says otherwise (the demo seed, whose organisations are already set up).
 */
export async function offerOnboarding(
  trx: Tx,
  tenantId: string,
  status: Extract<GuideStatus, 'open' | 'not_offered'> = 'open',
): Promise<void> {
  await trx.tenant_onboarding.createMany({
    data: [{ tenant_id: tenantId, guide_status: status }],
    skipDuplicates: true,
  });
}
