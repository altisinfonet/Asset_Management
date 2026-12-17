// Organisation lifecycle (M6-TOPS-02, ED-94): cancelled organisations notified and purged on schedule.
export {
  ORGANISATION_LIFECYCLE_JOB,
  runOrganisationLifecycle,
  type LifecycleJobDeps,
  type LifecycleRunResult,
} from './lifecycle-job.js';
export { mailLifecycleNotice, type LifecycleNotice } from './lifecycle-mail.js';
export { OrganisationLifecycleModule } from './organisation-lifecycle.module.js';
