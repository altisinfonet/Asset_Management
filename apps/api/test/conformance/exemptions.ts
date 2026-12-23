/**
 * Operations the conformance suite (M5-API-05, ED-76) cannot check GENERICALLY, per check, with the reason. Every
 * other operation of the contract is checked automatically, so a new operation is covered without an edit here.
 * Each entry must name an operation that exists (the suite fails on a stale entry), and the behaviour it skips must
 * be covered by the operation's own e2e suite (named in the reason).
 *
 * Keep this list short: prefer fixing the example in gen.mjs (`[M5-API-DOCS]`) so the generic check can run.
 */
export type Check =
  | 'unauthenticated'
  | 'forbidden'
  | 'notFound'
  | 'validation'
  | 'malformedJson'
  | 'create'
  | 'idempotencyRequired'
  | 'pagination'
  | 'etag'
  | 'audit'
  | 'outbox';

export const EXEMPT: Record<Check, Record<string, string>> = {
  unauthenticated: {},
  forbidden: {},
  notFound: {},
  validation: {},
  malformedJson: {},
  create: {
    createNewOrganisation:
      "Creates a NEW organisation and switches the caller's browser session there (the session the suite runs on ends); test/signup covers it (ED-78).",
  },
  idempotencyRequired: {},
  pagination: {
    listSupportSessionActivity:
      'A support session is started only by an operator from the operator console with a grant in force (ED-82); test/support-access pages its activity.',
  },
  etag: {
    getSnipeItRun:
      'A run needs a reachable Snipe-IT source (the fake server of test/integrations, which covers its ETag).',
  },
  audit: {},
  // Outbox events are domain events (what webhooks and notifications react to). These records are access and
  // configuration, audited but never announced (ED-74: the event catalogue has no event for them).
  outbox: {
    createApiKey: 'An API key is a credential: audited (`api_key.created`), never an event.',
    createUser: 'A login account: audited (`user.created`) and invited by mail, never an event.',
    createIntegrationConnection: 'A connection holds a credential: audited, never an event.',
    createWebhookEndpoint:
      'Configuration of where events go: audited (`webhook_endpoint.created`), never an event itself.',
    createNotificationChannel:
      'Configuration of where team alerts are posted: audited (`notification_channel.created`), never an event.',
    createAssetReceipt:
      'The events are per asset received (`asset.created`, aggregate = the asset), not for the receipt; test/stock covers them.',
    grantSupportAccess:
      'Support access is access configuration: audited (`support.access.granted`), never an event; the session it allows announces itself (`support.session_started`); test/support-access covers both (ED-82).',
  },
};
