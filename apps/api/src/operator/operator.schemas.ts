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

// M6-BILL-05 (ED-77): the Plan action
const isoDay = z.iso.date();
export const planUpdateSchema = z
  .object({
    plan_key: z.enum(['free', 'starter', 'pro', 'enterprise']),
    payment: z.enum(['card', 'invoiced', 'none']),
    asset_limit: z.number().int().min(0).max(10_000_000).nullable().optional(),
    user_limit: z.number().int().min(1).max(1_000_000).nullable().optional(),
    addons: z
      .array(z.enum(['saml']))
      .max(1)
      .optional(),
    contract_start: isoDay.nullable().optional(),
    contract_end: isoDay.nullable().optional(),
    grace_days: z.number().int().min(0).max(365).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    // M6-TOPS-03 (ED-81): the storage and audit-retention quotas agreed for this organisation (null = the plan's)
    storage_limit_bytes: z.number().int().min(0).max(109_951_162_777_600).nullable().optional(),
    audit_retention_months: z.number().int().min(1).max(120).nullable().optional(),
  })
  .strict();
export type PlanUpdateBody = z.infer<typeof planUpdateSchema>;

// ED-78: approving a second Free organisation, and the funnel
export const freeApprovalSchema = z
  .object({
    email: z.string().trim().max(320).pipe(z.email()),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type FreeApprovalBody = z.infer<typeof freeApprovalSchema>;

// ED-81: an operator marks the refund of a paid but unfinished sign-up as done
export const unfinishedResolveSchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .strict()
  .optional()
  .transform((v) => v ?? {});
export type UnfinishedResolveBody = z.infer<typeof unfinishedResolveSchema>;

export const funnelQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
});
