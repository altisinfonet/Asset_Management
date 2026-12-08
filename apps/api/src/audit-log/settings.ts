import { z } from 'zod';

/**
 * `PUT /v1/settings/audit-log` (M5-AUD-02, ED-73): how many whole months the organisation keeps its audit log,
 * stored in `app.tenant.settings.audit_log.retention_months` (`null` = as long as the service keeps it). Reading the
 * stored value and the retention in force live with the retention job (`retention/audit-retention.ts`), which runs
 * as `app_retention` and must not depend on this module.
 */
export const auditLogSettingsUpdateSchema = z.strictObject({
  retention_months: z.number().int().min(1).max(1200).nullable(),
});
export type AuditLogSettingsUpdate = z.output<typeof auditLogSettingsUpdateSchema>;
