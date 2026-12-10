import { describe, expect, it } from 'vitest';
import { loadProblemCodes } from '../../test/support/contract.js';
import { ApiProblem, PROBLEM_CATALOG } from '../platform/index.js';
import { AUTH_PROBLEM_CODES, authProblem } from './problems.js';

describe('auth problem codes', () => {
  const contract = loadProblemCodes();

  it('are all in the platform PROBLEM_CATALOG with a status the contract documents', () => {
    for (const code of AUTH_PROBLEM_CODES) {
      expect(PROBLEM_CATALOG[code], code).toBeDefined();
      expect(contract[code], `${code} in openapi x-problem-codes`).toContain(
        PROBLEM_CATALOG[code].status,
      );
    }
  });

  it('every helper throws an ApiProblem whose code is an auth code', () => {
    const problems = [
      authProblem.invalidCredentials(),
      authProblem.accountLocked(30),
      authProblem.sessionExpired(),
      authProblem.csrfInvalid(),
      authProblem.mfaEnrolmentRequired(),
      authProblem.mfaRequiredByPolicy(),
      authProblem.reauthFailed(),
      authProblem.mfaInvalidCode(),
      authProblem.mfaChallengeExpired(),
      authProblem.tokenInvalid(),
      authProblem.tokenExpired(),
      authProblem.invitationNotFound(),
      authProblem.invitationExpired(),
      authProblem.cannotRevokeCurrent(),
      authProblem.mfaAlreadyEnrolled(),
      authProblem.invalidGrant(),
      authProblem.invalidClient(),
      authProblem.accessTokenExpired(),
      authProblem.deviceSignedOut(),
      authProblem.refreshTokenReused(),
      authProblem.tenantInactive(),
      // ED-82
      authProblem.supportReadOnly(),
      authProblem.supportNotAllowed(),
      authProblem.supportSessionEnded(),
    ];
    expect(new Set(problems.map((p) => p.code))).toEqual(new Set(AUTH_PROBLEM_CODES));
    for (const p of problems) expect(p).toBeInstanceOf(ApiProblem);
  });

  it('tenant-inactive is 403 with the sentence the sign-in screens show', () => {
    const p = authProblem.tenantInactive();
    expect([p.getStatus(), p.code, p.detail]).toEqual([
      403,
      'tenant-inactive',
      'This workspace is not active. Contact your administrator.',
    ]);
  });

  it('support-session-ended is 401 and clears the support cookie when given one (ED-82)', () => {
    const p = authProblem.supportSessionEnded('at_support=; Max-Age=0');
    expect([p.getStatus(), p.code, p.extraHeaders['Set-Cookie']]).toEqual([
      401,
      'support-session-ended',
      'at_support=; Max-Age=0',
    ]);
    expect(authProblem.supportReadOnly().getStatus()).toBe(403);
    expect(authProblem.supportNotAllowed().getStatus()).toBe(403);
  });

  it('mfa-invalid-code is 401 on login and 422 when confirming an enrolment', () => {
    expect(authProblem.mfaInvalidCode().getStatus()).toBe(401);
    expect(authProblem.mfaInvalidCode(422).getStatus()).toBe(422);
  });

  it('account-locked carries Retry-After (rounded up, at least 1)', () => {
    expect(authProblem.accountLocked(0.2).extraHeaders['Retry-After']).toBe('1');
    expect(authProblem.accountLocked(61.5).extraHeaders['Retry-After']).toBe('62');
  });
});
