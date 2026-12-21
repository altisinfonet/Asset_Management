import { isIP } from 'node:net';
import { z } from 'zod';
import { GST_STATE_CODES, gstinValid } from '../billing/index.js';
import { IMAGE_KINDS, IMAGE_UPLOAD_TYPES, SMTP_SECURITY } from '../service-settings/index.js';

/** Bodies of `/v1/operator/settings` (ED-101). Every change carries the operator's authenticator code. */
const code = z.string().regex(/^\d{6}$/, 'a 6-digit code');
/** One line of text: a line break or another control character could forge a mail header. */
const line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !/\p{Cc}/u.test(v), 'One line of text, without control characters.');

const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

export const emailDraftSchema = z
  .object({
    host: z
      .string()
      .trim()
      .toLowerCase()
      .max(253)
      .refine(
        (v) => isIP(v) !== 0 || HOST_NAME.test(v),
        'Only the name of the server, for example smtp.example.com (no https:// and no port).',
      ),
    port: z.number().int().min(1).max(65535),
    security: z.enum(SMTP_SECURITY),
    username: line(320).nullable(),
    /** Left out: the stored one is kept. */
    password: z.string().min(1).max(500).optional(),
    from_name: line(100),
    from_email: z.email().max(254),
    code,
  })
  .strict();
export type EmailDraftBody = z.infer<typeof emailDraftSchema>;

export const codeOnlySchema = z.object({ code }).strict();
export type CodeOnlyBody = z.infer<typeof codeOnlySchema>;

export const imageKindParam = z.object({ kind: z.enum(IMAGE_KINDS) }).strict();
export type ImageKindParam = z.infer<typeof imageKindParam>;
export const imageUploadSchema = z
  .object({
    content_type: z.enum(IMAGE_UPLOAD_TYPES),
    /** At most 700 KB of bytes; the whole request is limited to 1 MiB. */
    data_base64: z.base64().min(1).max(960_000),
    code,
  })
  .strict();
export type ImageUploadBody = z.infer<typeof imageUploadSchema>;

const clientSecret = line(500, 8).optional();
export const generalSettingsSchema = z
  .object({
    support_email: z.email().max(254).nullable(),
    signup: z.enum(['server', 'on', 'off']),
    company: z
      .object({
        legal_name: line(200),
        address: z.string().trim().min(1).max(400),
        gstin: z
          .string()
          .trim()
          .toUpperCase()
          .refine(gstinValid, 'Not a valid GSTIN (15 characters with the right check character).')
          .nullable(),
        state_code: z
          .string()
          .refine((v) => GST_STATE_CODES.includes(v), 'Not a GST state code (two digits).'),
      })
      .strict()
      .refine((c) => !c.gstin || c.gstin.slice(0, 2) === c.state_code, {
        path: ['gstin'],
        message: 'The GSTIN starts with another state code than the state chosen.',
      })
      .nullable(),
    google: z
      .object({ client_id: line(300, 8), client_secret: clientSecret })
      .strict()
      .nullable(),
    microsoft: z
      .object({
        client_id: line(300, 8),
        client_secret: clientSecret,
        tenant: z
          .string()
          .trim()
          .toLowerCase()
          .regex(
            /^(common|organizations|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
            'common, organizations, consumers or a directory (tenant) id',
          ),
      })
      .strict()
      .nullable(),
    code,
  })
  .strict();
export type GeneralSettingsBody = z.infer<typeof generalSettingsSchema>;
