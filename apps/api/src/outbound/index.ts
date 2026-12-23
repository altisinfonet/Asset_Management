// Outbound HTTP under the SSRF policy (M5-SNIPE-01, ED-71): the reusable platform piece for every request to a
// customer-supplied URL (the Snipe-IT importer; webhooks, M5-HOOK-02).
export { OutboundPolicy, isPrivateAddress, unmapped } from './ssrf.js';
export { checkOutboundUrl, type OutboundUrlCheck } from './check-url.js';
export {
  guardedLookup,
  OutboundError,
  outboundRequest,
  parseOutboundUrl,
  type OutboundErrorKind,
  type OutboundRequest,
  type OutboundResponse,
} from './outbound.js';
