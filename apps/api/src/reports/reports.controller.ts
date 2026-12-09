import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { type OverviewQuery, overviewQuerySchema } from './overview.js';
import { ReportsService } from './reports.service.js';
import { PlanModule } from '../control-plane/index.js';

const keyParam = () =>
  new ZodValidationPipe(
    z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z_]+$/),
    'params',
  );
const idParam = () => new ZodValidationPipe(z.uuid(), 'params');

/** `/v1/reports` (tag Reports, M5-RPT-01/02). Contract: docs/engineering/openapi.yaml. */
@Controller('reports')
@PlanModule('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermission('report:read')
  catalogue(@CurrentAuth() auth: AuthContext) {
    return this.reports.catalogue(auth);
  }

  /** The Reports overview (founder request 2026-12-08): declared before `:key`, which would match it. */
  @Get('overview')
  @RequirePermission('report:read')
  overview(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(overviewQuerySchema, 'query')) query: OverviewQuery,
  ) {
    return this.reports.overview(auth, query);
  }

  @Get(':key')
  @RequirePermission('report:read')
  run(
    @CurrentAuth() auth: AuthContext,
    @Param('key', keyParam()) key: string,
    @Query() query: Record<string, string | string[] | undefined>,
  ) {
    return this.reports.run(auth, key, query);
  }
}

export const DASHBOARD_EXPIRING_DAYS = { default: 30, max: 365 } as const;
const expiringQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(DASHBOARD_EXPIRING_DAYS.max)
    .default(DASHBOARD_EXPIRING_DAYS.default),
});

/** `/v1/dashboard/*` (tag Reports, M5-RPT-03): one request per widget, so the page loads them lazily. */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly reports: ReportsService) {}

  @Get('counts')
  @RequirePermission('asset:read')
  counts(@CurrentAuth() auth: AuthContext) {
    return this.reports.counts(auth);
  }

  @Get('expiring')
  @RequirePermission('asset:read')
  expiring(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(expiringQuery, 'query')) query: z.output<typeof expiringQuery>,
  ) {
    return this.reports.expiring(auth, query.days);
  }

  @Get('overdue')
  @RequirePermission('asset:read')
  overdue(@CurrentAuth() auth: AuthContext) {
    return this.reports.overdue(auth);
  }

  @Get('activity')
  @RequirePermission('asset:read')
  activity(@CurrentAuth() auth: AuthContext) {
    return this.reports.activity(auth);
  }

  @Get('low-stock')
  @RequirePermission('asset:read')
  lowStock(@CurrentAuth() auth: AuthContext) {
    return this.reports.lowStock(auth);
  }
}

/** `GET /v1/assets/{id}/depreciation` (tag Assets, M5-RPT-04): today's book value, computed on read. */
@Controller('assets')
export class AssetDepreciationController {
  constructor(private readonly reports: ReportsService) {}

  @Get(':id/depreciation')
  @RequirePermission('asset:read')
  depreciation(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.reports.depreciationOf(auth, id);
  }
}
