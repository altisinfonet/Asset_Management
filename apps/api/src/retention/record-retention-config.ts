import type { AppConfig } from '../config/env.js';
import type { RecordRetention } from './record-retention.js';

/** The record retention periods of the environment (`RETENTION_*`, ED-93): the scheduler and `cli retention:run`. */
export function recordRetentionOf(
  config: Pick<
    AppConfig,
    | 'RETENTION_SESSION_DAYS'
    | 'RETENTION_SECURITY_EVENT_MONTHS'
    | 'RETENTION_OPERATOR_AUDIT_MONTHS'
    | 'RETENTION_NOTIFICATION_MONTHS'
    | 'RETENTION_SUPPORT_REQUEST_MONTHS'
    | 'RETENTION_SIGNUP_DAYS'
    | 'RETENTION_BATCH_SIZE'
  >,
): RecordRetention {
  return {
    sessionDays: config.RETENTION_SESSION_DAYS,
    securityEventMonths: config.RETENTION_SECURITY_EVENT_MONTHS,
    operatorAuditMonths: config.RETENTION_OPERATOR_AUDIT_MONTHS,
    notificationMonths: config.RETENTION_NOTIFICATION_MONTHS,
    supportRequestMonths: config.RETENTION_SUPPORT_REQUEST_MONTHS,
    signupDays: config.RETENTION_SIGNUP_DAYS,
    batchSize: config.RETENTION_BATCH_SIZE,
  };
}
