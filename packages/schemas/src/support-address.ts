/**
 * The ONE place the support address of the product is written (ED-83): the API's default for `SUPPORT_EMAIL` (where
 * Contact support messages are sent), and what the web app and the phone app show until they know the server's. The
 * operator changes it without a release in Settings > General of the operator console (ED-101). The domain is
 * axemtra.com (ED-100); the mailbox itself is the founder's to create (FOUNDER-TODO).
 *
 * In a file without a schema: the web app's root needs it before zod is configured (SR-16, `validateWithoutEval`).
 */
export const SUPPORT_EMAIL = 'support@axemtra.com';
