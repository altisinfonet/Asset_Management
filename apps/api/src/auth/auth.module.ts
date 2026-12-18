import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessController } from './access.controller.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountSecurityService } from './account-security.service.js';
import { ApiKeysService } from './api-keys.service.js';
import { AuthMailer } from './auth-mailer.service.js';
import { NewDeviceService } from './new-device.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { AuthenticationService } from './authentication.service.js';
import { FederatedController } from './federated.controller.js';
import { FederatedService } from './federated.service.js';
import { LoginThrottle } from './login-throttle.service.js';
import { MfaService } from './mfa.service.js';
import { MobileAuthController } from './mobile-auth.controller.js';
import { MobileTokenService } from './mobile-token.service.js';
import { OrganisationSwitchService } from './organisation-switch.service.js';
import { PasswordService } from './password.service.js';
import { PolicyService } from './policy.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService } from './session.service.js';
import { SignupResumeHook } from './signup-resume.js';
import { SupportSessionService } from './support-sessions.service.js';
import { ThrottleService } from './throttle.service.js';
import { UsersService } from './users.service.js';
import { LanguagesController } from './languages.controller.js';

/**
 * Identity and access (M1-AUTH): passwords, browser sessions, MFA, invitations, password reset, API
 * keys, user management and the RBAC policy. Registers the global {@link AuthGuard} (every route must
 * declare an access rule). Auth errors are platform `ApiProblem`s (codes in PROBLEM_CATALOG), rendered
 * by the platform ProblemFilter: there is no import-order dependency.
 *
 * Needs the ports AUDIT_WRITER, MAIL_SENDER and SECRET_BOX from the platform module, and (global)
 * TenancyService, IdentityLookupService, ControlPlaneService.
 */
@Module({
  controllers: [
    AuthController,
    AccessController,
    MobileAuthController,
    LanguagesController,
    FederatedController,
  ],
  providers: [
    PolicyService,
    PasswordService,
    ThrottleService,
    RateLimitService,
    LoginThrottle,
    SecurityLogService,
    SessionService,
    MfaService,
    MobileTokenService,
    AuthMailer,
    NewDeviceService,
    AuthService,
    AccountSecurityService,
    AccountDeletionService,
    UsersService,
    ApiKeysService,
    AuthenticationService,
    OrganisationSwitchService,
    SignupResumeHook,
    SupportSessionService,
    FederatedService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [
    PolicyService,
    AuthService,
    ThrottleService,
    MobileTokenService,
    RateLimitService,
    PasswordService,
    SecurityLogService,
    SessionService,
    // ED-78 (2026-12-09): a signed-in person's new organisation, or an invitation joined in the app, ends in a switch
    OrganisationSwitchService,
    // ED-78 (2026-12-09): signing in with a pending sign-up's email and password resumes it
    SignupResumeHook,
    // ED-82: the support console (settings, operator console, the request audit hook) ends and audits sessions
    SupportSessionService,
    // ED-98: a sign-up made with Google or Microsoft opens its ticket here
    FederatedService,
  ],
})
export class AuthModule {}
