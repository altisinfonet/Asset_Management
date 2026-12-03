// Public facade of the onboarding module (M4-TOPS-03, ED-60). Other modules import from here only.
export { ACTIVATION_ASSET_COUNT, recordAssetCreated, recordLabelPrinted } from './activation.js';
export { OnboardingModule } from './onboarding.module.js';
export { OnboardingService, offerOnboarding, onboardingDto } from './onboarding.service.js';
export { OrganisationSettingsService } from './organisation-settings.service.js';
export {
  GUIDE_STATUSES,
  ONBOARDING_STEPS,
  isKnownCurrency,
  parseSteps,
  type GuideStatus,
  type OnboardingStepKey,
} from './schemas.js';
