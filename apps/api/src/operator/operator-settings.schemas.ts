import { isIP } from 'node:net';
import { z } from 'zod';
import { CIN_PATTERN } from '@assettracker/schemas';
import { GST_STATE_CODES, gstinValid } from '../billing/index.js';
import {
  IMAGE_KINDS,
  IMAGE_UPLOAD_TYPES,
  R2_ACCOUNT_ID,
  R2_JURISDICTIONS,
  S3_REGION,
  SMTP_SECURITY,
  STORAGE_BUCKET,
} from '../service-settings/index.js';

/** Bodies of `/v1/operator/settings` (ED-101, ED-102). Every change carries the operator's authenticator code. */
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
        cin: z
          .string()
          .trim()
          .toUpperCase()
          .regex(CIN_PATTERN, 'Not a valid CIN (21 characters, for example U12345WB2020PTC123456).')
          .nullable()
          .default(null),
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

const storageAccount = {
  bucket: z
    .string()
    .trim()
    .regex(STORAGE_BUCKET, 'Small letters, digits and hyphens, 3 to 63 characters, without a dot.'),
  access_key_id: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,128}$/, 'Not an access key ID.'),
  /** Left out: the stored one is kept, only when nothing else changed. */
  secret_key: z
    .string()
    .trim()
    .regex(/^[\x21-\x7e]{8,200}$/, 'Not a secret key: 8 to 200 characters without spaces.')
    .optional(),
  code,
};
/** The address is built from these values (`storageAddress`): there is no field for one. */
export const storageDraftSchema = z.discriminatedUnion('provider', [
  z
    .object({
      provider: z.literal('r2'),
      ...storageAccount,
      account_id: z
        .string()
        .trim()
        .regex(R2_ACCOUNT_ID, 'The account ID has 32 characters: digits and small letters a to f.'),
      jurisdiction: z.enum(R2_JURISDICTIONS),
    })
    .strict(),
  z
    .object({
      provider: z.literal('s3'),
      ...storageAccount,
      region: z.string().trim().regex(S3_REGION, 'Not an Amazon region, for example ap-south-1.'),
    })
    .strict(),
]);
export type StorageDraftBody = z.infer<typeof storageDraftSchema>;

export const storageBrowserSchema = z
  .object({ result: z.enum(['ok', 'upload-failed', 'download-failed']) })
  .strict();
export type StorageBrowserBody = z.infer<typeof storageBrowserSchema>;
