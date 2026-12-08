import { Module } from '@nestjs/common';
import { AuditLogController, AuditLogSettingsController } from './audit-log.controller.js';
import { AuditLogService } from './audit-log.service.js';

/**
 * The audit log screen (M5-AUD-01/02, ED-73): reading the organisation's audit log with filters, the facets of those
 * filters and the organisation's audit retention. Writing the log stays with the AUDIT_WRITER port (src/audit); the
 * export is an `export.run` job of the exports module (resource `audit_log`) that pages through this module's reader.
 */
@Module({
  controllers: [AuditLogController, AuditLogSettingsController],
  providers: [AuditLogService],
  exports: [AuditLogService],
})
export class AuditLogModule {}
