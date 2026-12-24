import { Readable } from 'node:stream';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { LANGUAGE_CODES, regionalDefaults } from '@assettracker/schemas';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo, OperatorOnly, Public } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import { OperatorAuthService } from './operator-auth.service.js';
import { CurrentOperator, type OperatorContext, operatorSessionDto } from './operator-context.js';
import { OperatorDemoResetService } from './operator-demo-reset.service.js';
import { OperatorOrganisationsService } from './operator-organisations.service.js';
import { OperatorPlansService } from './operator-plans.service.js';
import { OperatorSupportRequestsService } from './operator-support-requests.service.js';
import { OperatorSupportService } from './operator-support.service.js';
import { OperatorUsageService } from './operator-usage.service.js';
import {
  type AuditFilters,
  type CancelOrganisationBody,
  cancelOrganisationSchema,
  type LegalHoldBody,
  legalHoldSchema,
  type AuditListQuery,
  auditExportQuery,
  auditListQuery,
  type CreateOrganisationBody,
  funnelQuery,
  type PlanUpdateBody,
  planUpdateSchema,
  createOrganisationSchema,
  type OperatorLoginBody,
  operatorLoginSchema,
  organisationIdParam,
  organisationListQuery,
  type OrganisationListQuery,
  organisationUsageQuery,
  type OrganisationUsageQuery,
  type StatusChangeBody,
  statusChangeSchema,
  type SupportRequestListQuery,
  supportRequestListQuery,
  type UnfinishedResolveBody,
  unfinishedResolveSchema,
} from './operator.schemas.js';

const NoStore = () => Header('Cache-Control', 'no-store');

/**
 * `/v1/operator/*` (tag Operator, M4-TOPS-01, ED-58). Every route but the sign-in is `@OperatorOnly()`: the
 * operator guard authenticates it from the operator cookie; tenant credentials are never read here.
 */
@Controller('operator')
export class OperatorController {
  constructor(
    private readonly auth: OperatorAuthService,
    private readonly organisations: OperatorOrganisationsService,
    private readonly audit: OperatorAuditService,
    private readonly plans: OperatorPlansService,
    private readonly support: OperatorSupportService,
    private readonly supportRequests: OperatorSupportRequestsService,
    private readonly usage: OperatorUsageService,
    private readonly demoResets: OperatorDemoResetService,
  ) {}

  @Post('auth/login')
  @Public()
  @HttpCode(200)
  @NoStore()
  async login(
    @Body(new ZodValidationPipe(operatorLoginSchema)) body: OperatorLoginBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { context, cookie } = await this.auth.login(body, client);
    void reply.header('set-cookie', cookie);
    return operatorSessionDto(context);
  }

  @Post('auth/logout')
  @OperatorOnly()
  @HttpCode(204)
  async logout(
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    // ED-82: the operator's support sessions end with the console session
    await this.support.endForOperator(operator, client);
    void reply.header('set-cookie', await this.auth.logout(operator, client));
  }

  @Get('auth/me')
  @OperatorOnly()
  @NoStore()
  me(@CurrentOperator() operator: OperatorContext) {
    return operatorSessionDto(operator);
  }

  @Get('organisations')
  @OperatorOnly()
  @NoStore()
  list(@Query(new ZodValidationPipe(organisationListQuery, 'query')) query: OrganisationListQuery) {
    return this.organisations.list(query);
  }

  @Post('organisations')
  @OperatorOnly()
  @HttpCode(201)
  create(
    @Body(new ZodValidationPipe(createOrganisationSchema)) body: CreateOrganisationBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    // ED-87: left out, the language and regional format of the operator's browser
    const browser = regionalDefaults(acceptLanguage, LANGUAGE_CODES);
    return this.organisations.create(
      {
        ...body,
        language: body.language ?? browser.language,
        locale: body.locale ?? browser.locale,
      },
      operator,
      client,
    );
  }

  @Post('organisations/:id/resend-invitation')
  @OperatorOnly()
  @HttpCode(204)
  async resend(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.organisations.resendInvitation(params.id, operator, client);
  }

  /** M6-TOPS-03 (ED-96): one organisation's usage over a period; written to the operator audit log. */
  @Get('organisations/:id/usage')
  @OperatorOnly()
  @NoStore()
  organisationUsage(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Query(new ZodValidationPipe(organisationUsageQuery, 'query')) query: OrganisationUsageQuery,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.usage.organisationUsage(params.id, query.range, operator, client);
  }

  @Post('organisations/:id/suspend')
  @OperatorOnly()
  @HttpCode(200)
  suspend(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(statusChangeSchema)) body: StatusChangeBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.organisations.suspend(params.id, body.reason, operator, client);
  }

  @Post('organisations/:id/reactivate')
  @OperatorOnly()
  @HttpCode(200)
  reactivate(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(statusChangeSchema)) body: StatusChangeBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.organisations.reactivate(params.id, body.reason, operator, client);
  }

  // ---- M6-TOPS-02 (ED-94): the organisation lifecycle

  @Post('organisations/:id/cancel')
  @OperatorOnly()
  @HttpCode(200)
  cancel(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(cancelOrganisationSchema)) body: CancelOrganisationBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.organisations.cancel(params.id, body, operator, client);
  }

  @Post('organisations/:id/undo-cancel')
  @OperatorOnly()
  @HttpCode(200)
  undoCancel(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(statusChangeSchema)) body: StatusChangeBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.organisations.undoCancel(params.id, body.reason, operator, client);
  }

  @Put('organisations/:id/legal-hold')
  @OperatorOnly()
  @HttpCode(200)
  legalHold(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(legalHoldSchema)) body: LegalHoldBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.organisations.setLegalHold(params.id, body, operator, client);
  }

  // ---- ED-110: "Reset demo data" of the sales demo organisation (run by the scheduler)

  @Post('organisations/:id/demo-reset')
  @OperatorOnly()
  @HttpCode(202)
  requestDemoReset(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.demoResets.request(params.id, operator, client);
  }

  @Get('organisations/:id/demo-reset')
  @OperatorOnly()
  @NoStore()
  demoReset(@Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string }) {
    return this.demoResets.status(params.id);
  }

  @Get('audit-events')
  @OperatorOnly()
  @NoStore()
  auditEvents(@Query(new ZodValidationPipe(auditListQuery, 'query')) query: AuditListQuery) {
    return this.audit.list(query);
  }

  /** The filtered audit log as a CSV file (0.6.7): one line per entry, newest first. */
  @Get('audit-events/export')
  @OperatorOnly()
  exportAuditEvents(
    @Query(new ZodValidationPipe(auditExportQuery, 'query')) query: AuditFilters,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): StreamableFile {
    void reply.header('cache-control', 'private, no-store');
    void reply.header('x-content-type-options', 'nosniff');
    const day = new Date().toISOString().slice(0, 10);
    return new StreamableFile(Readable.from(this.audit.exportCsv(query)), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="operator-audit-${day}.csv"`,
    });
  }

  /** The operator accounts (the audit log's operator filter). */
  @Get('operators')
  @OperatorOnly()
  @NoStore()
  operators() {
    return this.audit.operators();
  }

  // ---- M6 (ED-77, ED-78): the Plan action, second Free organisations, the sign-up funnel

  @Get('organisations/:id/plan')
  @OperatorOnly()
  @NoStore()
  getPlan(@Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string }) {
    return this.plans.get(params.id);
  }

  @Put('organisations/:id/plan')
  @OperatorOnly()
  @HttpCode(200)
  setPlan(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(planUpdateSchema)) body: PlanUpdateBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.plans.set(params.id, body, operator, client);
  }

  @Get('funnel')
  @OperatorOnly()
  @NoStore()
  funnel(@Query(new ZodValidationPipe(funnelQuery, 'query')) query: { days?: number }) {
    return this.plans.funnel(query.days ?? 30);
  }

  // ---- M6-BILL-03 (ED-81): paid but unfinished sign-ups

  @Get('unfinished-signups')
  @OperatorOnly()
  @NoStore()
  unfinishedSignups() {
    return this.plans.unfinished();
  }

  @Post('unfinished-signups/:id/resolve')
  @OperatorOnly()
  @HttpCode(200)
  resolveUnfinishedSignup(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(unfinishedResolveSchema)) body: UnfinishedResolveBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.plans.resolveUnfinished(params.id, body, operator, client);
  }

  // ---- M6-TOPS-06 follow-up (ED-83): the Contact support messages of every organisation (read only)

  @Get('support-requests')
  @OperatorOnly()
  @NoStore()
  supportRequestList(
    @Query(new ZodValidationPipe(supportRequestListQuery, 'query')) query: SupportRequestListQuery,
  ) {
    return this.supportRequests.list(query);
  }
}
