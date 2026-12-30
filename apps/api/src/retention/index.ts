// Retention (M4-DB-02, ED-62): what deletes or drops data, run as the role `app_retention` over its own pool
// (`RETENTION_DATABASE_URL`, scheduler and CLI only). The runtime role can do none of it.
export { RetentionRefusedError, type RetentionActor } from './actor.js';
// M5-AUD-02 (ED-73): each organisation's own audit retention, by row deletion under its RLS context
export {
  decideAuditRetention,
  effectiveRetentionMonths,
  purgeExpiredAuditEntries,
  purgeMaximum,
  readRetentionPlanState,
  storedRetentionMonths,
  type AuditPurge,
  type RetentionDecision,
  type RetentionPlanState,
} from './audit-retention.js';
export {
  dropExpiredPartitions,
  insertOperatorAudit,
  retentionCutoff,
  type DroppedPartitions,
  type PartitionRetention,
} from './partitions.js';
export {
  KEPT_OPERATOR_AUDIT_ACTIONS,
  KEPT_OPERATOR_AUDIT_PREFIX,
  monthsBefore,
  purgeExpiredRecords,
  recordCutoffs,
  type RecordPurge,
  type RecordRetention,
} from './record-retention.js';
export {
  ERASED_NAME,
  ERASED_SUPPORT_MESSAGE,
  eraseDeletedAccount,
  eraseDueAccounts,
  erasePerson,
  eraseRequestedPeople,
  type ErasureRunResult,
  erasedEmail,
  type ErasePersonResult,
} from './person-erasure.js';
// AUDIT B.163 (ED-112): the billing records (payments, refunds, invoices, credit notes) after 8 financial years
export {
  BILLING_RETENTION_YEARS,
  billingRetentionCutoff,
  purgeExpiredBillingRecords,
  type BillingPurge,
} from './billing-retention.js';
export {
  IDENTITY_TENANT_TABLES,
  KEPT_BILLING_TABLES,
  purgeTenant,
  tenantObjectKeys,
  tombstoneHash,
  type PurgeTenantResult,
} from './tenant-purge.js';
export { recordRetentionOf } from './record-retention-config.js';
