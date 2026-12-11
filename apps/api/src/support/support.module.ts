import { Module } from '@nestjs/common';
import { SupportRequestMailer } from './support-request-mailer.js';
import { SupportRequestsService } from './support-requests.service.js';
import { SupportController } from './support.controller.js';

/**
 * Help and support (M6-TOPS-06, ED-83): the Contact support message (`POST /v1/support/requests`) and the two emails
 * the outbox relay sends for it (to the support team, and the confirmation to the person). Letting support look
 * into the organisation's data is the support console (src/support-access, ED-82).
 */
@Module({
  controllers: [SupportController],
  providers: [SupportRequestsService, SupportRequestMailer],
  exports: [SupportRequestsService],
})
export class SupportModule {}
