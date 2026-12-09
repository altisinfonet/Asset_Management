import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { BillingModule } from '../billing/index.js';
import { NewOrganisationController, SignupController } from './signup.controller.js';
import { SignupService } from './signup.service.js';

/**
 * Public self-service sign-up (M6-TOPS-01, M6-TOPS-03; ED-78). Needs the auth module (passwords, the invitation
 * acceptance, throttles, the security log), the billing module (the payment provider, the control-plane mailer) and
 * (global) TenancyService, IdentityDb, the entitlement source and the secret box.
 */
@Module({
  imports: [AuthModule, BillingModule],
  controllers: [SignupController, NewOrganisationController],
  providers: [SignupService],
  exports: [SignupService],
})
export class SignupModule {}
