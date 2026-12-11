// Public facade of Help and support (M6-TOPS-06, ED-83). Other modules import from here only.
export { SupportModule } from './support.module.js';
export { SupportRequestMailer } from './support-request-mailer.js';
export {
  SUPPORT_REQUEST_CREATED,
  SupportRequestsService,
  type SupportRequestDto,
} from './support-requests.service.js';
export { supportReference } from './reference.js';
