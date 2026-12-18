import type { FieldOption } from './custom-fields.js';

/** Row -> API object mappers (openapi schemas Category, Manufacturer, AssetModel, ...). */

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
export const isoDate = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null;

interface Stamped {
  id: string;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}
const stamps = (r: Stamped) => ({
  id: r.id,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
  archived_at: iso(r.archived_at),
});

export const categoryDto = (
  r: Stamped & {
    name: string;
    kind: string;
    tag_prefix: string | null;
    description: string | null;
  },
) => ({
  ...stamps(r),
  name: r.name,
  kind: r.kind,
  tag_prefix: r.tag_prefix,
  description: r.description,
});

export const manufacturerDto = (
  r: Stamped & {
    name: string;
    url: string | null;
    support_url: string | null;
    support_email: string | null;
    support_phone: string | null;
    notes: string | null;
  },
) => ({
  ...stamps(r),
  name: r.name,
  url: r.url,
  support_url: r.support_url,
  support_email: r.support_email,
  support_phone: r.support_phone,
  notes: r.notes,
});

export const vendorDto = (
  r: Stamped & {
    name: string;
    contact_name: string | null;
    contact_email: string | null;
    phone: string | null;
    url: string | null;
    address: string | null;
    notes: string | null;
  },
) => ({
  ...stamps(r),
  name: r.name,
  contact_name: r.contact_name,
  contact_email: r.contact_email,
  phone: r.phone,
  url: r.url,
  address: r.address,
  notes: r.notes,
});

export const modelDto = (
  r: Stamped & {
    category_id: string;
    manufacturer_id: string | null;
    name: string;
    model_number: string | null;
    default_depreciation_months: number | null;
    eol_date: Date | null;
    notes: string | null;
    image_attachment_id: string | null;
    min_in_stock?: number | null;
    residual_percent?: { toNumber(): number } | null;
  },
) => ({
  ...stamps(r),
  category_id: r.category_id,
  manufacturer_id: r.manufacturer_id,
  name: r.name,
  model_number: r.model_number,
  default_depreciation_months: r.default_depreciation_months,
  eol_date: isoDate(r.eol_date),
  notes: r.notes,
  image_attachment_id: r.image_attachment_id,
  min_in_stock: r.min_in_stock ?? null,
  residual_percent: r.residual_percent ? r.residual_percent.toNumber() : null,
});

export const statusLabelDto = (
  r: Stamped & {
    name: string;
    state_type: string;
    color: string | null;
    description: string | null;
    position: number;
    is_default: boolean;
  },
) => ({
  ...stamps(r),
  name: r.name,
  state_type: r.state_type,
  color: r.color,
  description: r.description,
  position: r.position,
  is_default: r.is_default,
});

export const customFieldDto = (
  r: Stamped & {
    category_id: string | null;
    key: string;
    label: string;
    data_type: string;
    required: boolean;
    options: unknown;
    validation: unknown;
    help_text: string | null;
    position: number;
    show_in_list: boolean;
  },
) => ({
  ...stamps(r),
  category_id: r.category_id,
  key: r.key,
  label: r.label,
  data_type: r.data_type,
  required: r.required,
  options: normaliseOptions(r.options),
  validation: (r.validation as Record<string, unknown> | null) ?? null,
  help_text: r.help_text,
  position: r.position,
  show_in_list: r.show_in_list,
});

export interface LocationCounts {
  asset_count: number;
  direct_asset_count: number;
  child_count: number;
}

/** Schema `Location`; the counts are present on the location endpoints, absent when embedded in an asset. */
export const locationDto = (
  r: Stamped & {
    parent_id: string | null;
    company_id: string;
    name: string;
    kind: string;
    code: string | null;
    address: unknown;
    latitude: { toString(): string } | null;
    longitude: { toString(): string } | null;
    notes: string | null;
    depth: number;
    ancestor_ids: string[];
    is_main_site: boolean;
  },
  counts?: LocationCounts,
) => ({
  ...stamps(r),
  parent_id: r.parent_id,
  company_id: r.company_id,
  name: r.name,
  kind: r.kind,
  code: r.code,
  address: (r.address as Record<string, unknown> | null) ?? null,
  latitude: r.latitude === null ? null : Number(r.latitude.toString()),
  longitude: r.longitude === null ? null : Number(r.longitude.toString()),
  notes: r.notes,
  depth: r.depth,
  ancestor_ids: r.ancestor_ids,
  // 0.8.6 (B.127): the organisation's main site (head office), preselected for new assets by the clients
  is_main_site: r.is_main_site,
  ...(counts ?? {}),
});

export interface DepartmentCounts {
  person_count: number;
  asset_count: number;
}

/** Schema `Department`; the counts and the manager name are present on the department endpoints, absent when embedded in an asset. */
export const departmentDto = (
  r: Stamped & {
    name: string;
    code: string | null;
    description: string | null;
    manager_person_id: string | null;
  },
  extra: { counts?: DepartmentCounts; managerName?: string | null } = {},
) => ({
  ...stamps(r),
  name: r.name,
  code: r.code,
  description: r.description,
  manager_person_id: r.manager_person_id,
  manager_name: extra.managerName ?? null,
  ...(extra.counts ?? {}),
});

/**
 * Options are stored as `[{value, label?}]`. Rows written by earlier seeds hold plain strings;
 * they read back in the canonical shape.
 */
export function normaliseOptions(raw: unknown): FieldOption[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.flatMap((o): FieldOption[] => {
    if (typeof o === 'string') return [{ value: o, label: o }];
    if (o && typeof o === 'object' && typeof (o as { value?: unknown }).value === 'string') {
      const { value, label } = o as { value: string; label?: unknown };
      return [typeof label === 'string' ? { value, label } : { value }];
    }
    return [];
  });
}
