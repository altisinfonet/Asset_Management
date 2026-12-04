import { Module, type OnModuleInit } from '@nestjs/common';
import { JobHandlerRegistry } from '../jobs/index.js';
import { DATA_EXPORT_JOB, DATA_EXPORT_SWEEP_JOB, DataExportRunner } from './data-export-runner.js';
import { DataExportController } from './data-export.controller.js';
import { DataExportService } from './data-export.service.js';

/**
 * Full data export of an organisation (M4-SHA-02, ED-63): data portability and DPDP access requests. The API
 * stores the request and queues `data_export.run`; the worker (`DataExportRunner`) writes the zip archive (CSV per
 * entity, a JSON bundle, re-importable CSVs, the original files) through the StorageAdapter and publishes
 * `data_export.ready` or `.failed` (a notification and an email to the requester). `data_export.sweep` deletes
 * archives after DATA_EXPORT_RETENTION_DAYS.
 */
@Module({
  controllers: [DataExportController],
  providers: [DataExportService, DataExportRunner],
  exports: [DataExportService],
})
export class DataExportModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly runner: DataExportRunner,
  ) {}

  onModuleInit(): void {
    this.registry.registerTenant(DATA_EXPORT_JOB, (payload, ctx) => this.runner.run(payload, ctx));
    this.registry.registerTenant(DATA_EXPORT_SWEEP_JOB, (payload, ctx) =>
      this.runner.sweep(payload, ctx),
    );
  }
}
