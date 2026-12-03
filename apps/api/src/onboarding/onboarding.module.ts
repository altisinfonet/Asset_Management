import { Module } from '@nestjs/common';
import { OnboardingController, OrganisationSettingsController } from './onboarding.controller.js';
import { OnboardingService } from './onboarding.service.js';
import { OrganisationSettingsService } from './organisation-settings.service.js';

/**
 * First-run onboarding of an organisation (M4-TOPS-03, ED-60): the set-up guide, the organisation's name and
 * currency, and the activation events of the beta metrics (written by the registry and the label pipeline through
 * this facade).
 */
@Module({
  controllers: [OnboardingController, OrganisationSettingsController],
  providers: [OnboardingService, OrganisationSettingsService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
