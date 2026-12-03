import { z } from 'zod';

/** Request shapes of the operator console (contract tag Operator). */
export const operatorLoginSchema = z
  .object({
    email: z.string().trim().max(320).pipe(z.email()),
    password: z.string().min(1).max(1024),
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
  })
  .strict();
export type OperatorLoginBody = z.infer<typeof operatorLoginSchema>;

export const createOrganisationSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    owner_email: z.string().trim().max(320).pipe(z.email()),
    owner_name: z.string().trim().min(1).max(200).optional(),
    slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, '3-40 characters of a-z, 0-9 and -')
      .optional(),
    base_currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .strict();
export type CreateOrganisationBody = z.infer<typeof createOrganisationSchema>;

export const statusChangeSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict()
  .optional()
  .transform((v) => v ?? {});
export type StatusChangeBody = z.infer<typeof statusChangeSchema>;

export const organisationIdParam = z.object({ id: z.uuid() });

export const organisationListQuery = z.object({
  q: z.string().min(1).max(200).optional(),
});

export const auditListQuery = z.object({
  cursor: z.string().max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  organisation_id: z.uuid().optional(),
});
export type AuditListQuery = z.infer<typeof auditListQuery>;
