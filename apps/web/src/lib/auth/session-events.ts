/**
 * Tiny pub/sub so any API call that comes back `401` (outside the sign-in endpoints) can tell the
 * auth provider the session has ended, a `403 mfa-enrolment-required` that the session is
 * limited, and a `403 tenant-inactive` that its organisation is suspended, without every screen handling it.
 */
type Listener = () => void;

function channel() {
  const listeners = new Set<Listener>();
  return {
    on(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(): void {
      for (const listener of [...listeners]) listener();
    },
  };
}

const unauthorized = channel();
const enrolmentRequired = channel();
const tenantInactive = channel();

export const onUnauthorized = unauthorized.on;
export const reportUnauthorized = unauthorized.emit;

/** The tenant requires MFA and this session has not enrolled: everything but enrolment is 403. */
export const onMfaEnrolmentRequired = enrolmentRequired.on;
export const reportMfaEnrolmentRequired = enrolmentRequired.emit;

/** The session's organisation is suspended (`403 tenant-inactive`, ED-58): the app shows that, not an outage. */
export const onTenantInactive = tenantInactive.on;
export const reportTenantInactive = tenantInactive.emit;

const planLimit = channel();

/** A call came back `403 plan-limit-reached` (ED-77): the plan banner reads the plan again. */
export const onPlanLimit = planLimit.on;
export const reportPlanLimit = planLimit.emit;
