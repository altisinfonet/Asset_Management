import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { PlanEnforcement } from '../control-plane/index.js';
import { DepartmentsModule, DepartmentsService } from '../departments/index.js';
import { AttachmentsService, FilesModule } from '../files/index.js';
import { ImportModule } from '../importer/index.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import {
  AUDIT_WRITER,
  JOB_QUEUE,
  SECRET_BOX,
  STORAGE_ADAPTER,
  type AuditWriter,
  type JobQueue,
  type SecretBox,
  type StorageAdapter,
} from '../ports/index.js';
import {
  CategoriesService,
  CustomFieldsService,
  ManufacturersService,
  ModelsService,
  RegistryModule,
  StatusLabelsService,
  VendorsService,
} from '../registry/index.js';
import { AccessoriesService, ConsumablesService, StockModule } from '../stock/index.js';
import { ConnectionsService } from './connections.service.js';
import { ConnectionsController, SnipeItController } from './integrations.controller.js';
import { SNIPEIT_STEP_JOB, SNIPEIT_SWEEP_JOB, SnipeItRunner } from './snipeit/runner.js';
import { SnipeItRunsService } from './snipeit/runs.service.js';

/**
 * Integrations (M5-SNIPE-01..05, ED-71): connections to outside systems with envelope-encrypted credentials, and the
 * Snipe-IT importer. The API moves a run through its states; the worker (`snipeit.step`, ids only) reads the
 * Snipe-IT API through the SSRF-safe outbound client, stages the objects, and imports them in dependency order: the
 * record types through child imports of the M2 importer (their dry run and commit are its own), the reference data,
 * accessories, consumables, maintenances, files and history through the services of the API.
 */
@Module({
  imports: [ImportModule, RegistryModule, DepartmentsModule, StockModule, FilesModule],
  controllers: [ConnectionsController, SnipeItController],
  providers: [
    ConnectionsService,
    {
      provide: SnipeItRunner,
      inject: [
        ConnectionsService,
        JOB_QUEUE,
        AUDIT_WRITER,
        SECRET_BOX,
        STORAGE_ADAPTER,
        AttachmentsService,
        CategoriesService,
        ManufacturersService,
        VendorsService,
        ModelsService,
        StatusLabelsService,
        CustomFieldsService,
        DepartmentsService,
        AccessoriesService,
        ConsumablesService,
        APP_CONFIG,
        PlanEnforcement,
      ],
      useFactory: (
        connections: ConnectionsService,
        jobs: JobQueue,
        audit: AuditWriter,
        secretBox: SecretBox,
        storage: StorageAdapter,
        attachments: AttachmentsService,
        categories: CategoriesService,
        manufacturers: ManufacturersService,
        vendors: VendorsService,
        models: ModelsService,
        statusLabels: StatusLabelsService,
        customFields: CustomFieldsService,
        departments: DepartmentsService,
        accessories: AccessoriesService,
        consumables: ConsumablesService,
        config: AppConfig,
        plans: PlanEnforcement,
      ) =>
        new SnipeItRunner({
          connections,
          jobs,
          audit,
          secretBox,
          storage,
          attachments,
          categories,
          manufacturers,
          vendors,
          models,
          statusLabels,
          customFields,
          departments,
          accessories,
          consumables,
          config,
          // security review 2026-12-16: a run stages at most the plan's rows of one import per kind of object, and
          // the organisation's runs together at most its file storage
          planQuotas: async (tx, tenantId) => {
            const e = await plans.entitlements(tenantId, tx);
            return {
              importRows: e.quotas.importRows,
              storageBytes: e.quotas.storageBytes,
              plan: e.plan.name,
            };
          },
        }),
    },
    SnipeItRunsService,
  ],
  exports: [ConnectionsService, SnipeItRunsService, SnipeItRunner],
})
export class IntegrationsModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly runner: SnipeItRunner,
  ) {}

  onModuleInit(): void {
    this.registry.registerTenant(SNIPEIT_STEP_JOB, (payload, ctx) =>
      this.runner.step(payload as never, ctx),
    );
    this.registry.registerTenant(SNIPEIT_SWEEP_JOB, (payload, ctx) =>
      this.runner.sweep(payload, ctx),
    );
  }
}
