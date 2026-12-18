import { z } from 'zod';

/**
 * Help and support (M6-TOPS-06, ED-83), shared by the API, the web app and the phone app.
 *
 * {@link SUPPORT_EMAIL} is the ONE place the support address is written: the web's Help and support page and the
 * public "Delete your account" page, the phone app's Help and support screen, and the API's default for
 * `SUPPORT_EMAIL` (where Contact support messages are sent) all read it. The domain is axemtra.com (ED-100); the mailbox itself is the founder's to create (FOUNDER-TODO).
 * To change it: change it here, rebuild, and set `SUPPORT_EMAIL` on the server if the receiving mailbox differs.
 */
export const SUPPORT_EMAIL = 'support@axemtra.com';

/** What a Contact support message is about (`POST /v1/support/requests`). */
export const SUPPORT_CATEGORIES = ['question', 'problem', 'billing', 'other'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

/** Length of a Contact support message, in characters after trimming. */
export const SUPPORT_MESSAGE_MIN = 10;
export const SUPPORT_MESSAGE_MAX = 5000;

/** The longest `app_version` a client may send with a message. */
export const SUPPORT_APP_VERSION_MAX = 40;

/** The body of `POST /v1/support/requests` (schema `SupportRequestCreate`). */
export const supportRequestCreateSchema = z
  .object({
    category: z.enum(SUPPORT_CATEGORIES),
    message: z.string().trim().min(SUPPORT_MESSAGE_MIN).max(SUPPORT_MESSAGE_MAX),
    app_version: z.string().trim().min(1).max(SUPPORT_APP_VERSION_MAX).optional(),
  })
  .strict();
export type SupportRequestCreate = z.input<typeof supportRequestCreateSchema>;

/** A request's reference as the person and the support team see it: `SR-` and eight characters. */
export const SUPPORT_REFERENCE_PATTERN = /^SR-[0-9A-HJKMNP-TV-Z]{8}$/;
