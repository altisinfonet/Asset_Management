// Retention (M4-DB-02, ED-62): what deletes or drops data, run as the role `app_retention` over its own pool
// (`RETENTION_DATABASE_URL`, scheduler and CLI only). The runtime role can do none of it.
export { RetentionRefusedError, type RetentionActor } from './actor.js';
export {
  dropExpiredPartitions,
  insertOperatorAudit,
  retentionCutoff,
  type DroppedPartitions,
  type PartitionRetention,
} from './partitions.js';
export { ERASED_NAME, erasePerson, erasedEmail, type ErasePersonResult } from './person-erasure.js';
export {
  IDENTITY_TENANT_TABLES,
  purgeTenant,
  tenantObjectKeys,
  type PurgeTenantResult,
} from './tenant-purge.js';
