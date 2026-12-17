// Public facade of the data-export module (M4-SHA-02, ED-63). Other modules import from here only.
export { AUDIT_WINDOW_DAYS, EXPORTED_TABLES, NOT_EXPORTED, SECRET_COLUMN } from './catalogue.js';
export { FORMAT_VERSION } from './archive-builder.js';
export {
  DATA_EXPORT_JOB,
  DATA_EXPORT_SWEEP_JOB,
  DataExportRunner,
  STALE_RUN_MINUTES,
} from './data-export-runner.js';
export { DataExportModule } from './data-export.module.js';
export { DataExportService } from './data-export.service.js';
export {
  exportTenantArchive,
  TenantArchiveRefusedError,
  type TenantArchiveResult,
} from './tenant-archive.js';
