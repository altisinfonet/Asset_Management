// Public facade of the integrations module (M5-SNIPE, ED-71). Other modules import from here only.
export { IntegrationsModule } from './integrations.module.js';
export { ConnectionsService, credentialContext } from './connections.service.js';
export { SnipeItRunsService } from './snipeit/runs.service.js';
export { SNIPEIT_STEP_JOB, SNIPEIT_SWEEP_JOB, SnipeItRunner } from './snipeit/runner.js';
export { SnipeItClient, SnipeItError, normaliseBaseUrl, sourceKeyOf } from './snipeit/client.js';
