// Public facade of the licences module (M5-LIC, ED-66). Other modules import from here only.
export {
  DEFAULT_EXPIRY_ALERT_SETTINGS,
  EXPIRY_ALERTS_JOB,
  ExpiryAlertSettingsService,
  ExpiryAlerts,
  dueLead,
  parseExpiryAlertSettings,
  runExpiryAlerts,
  type ExpiryAlertSettings,
} from './expiry-alerts.js';
export { licenseDto, seatsUsedBy } from './dto.js';
export { LicensesModule } from './licenses.module.js';
export { LicensesService, keyContext } from './licenses.service.js';
export {
  licenseCreateSchema,
  licenseUpdateSchema,
  seatAssignSchema,
  type LicenseCreate,
  type LicenseUpdate,
  type SeatAssignBody,
} from './schemas.js';
