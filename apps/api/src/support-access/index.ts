// Public facade of the support console's organisation side (M6-TOPS-04, ED-82). Other modules import from here only.
export { SUPPORT_EXPIRY_JOB, SupportAccessModule } from './support-access.module.js';
export {
  SupportAccessService,
  supportGrantDto,
  supportSessionDto,
  type StartedSupportSession,
} from './support-access.service.js';
export { SUPPORT_DURATIONS, type SupportDuration } from './schemas.js';
