/**
 * Permission catalogue and built-in roles (M1-AUTH-01).
 *
 * Permissions are `resource:action` strings. The catalogue below is exactly the set of `x-permission`
 * values in docs/engineering/openapi.yaml (a unit test fails when they drift). Built-in role bundles
 * mirror `app.provision_tenant` (migration 0011), which seeds them per tenant; the e2e test
 * `role-seed` fails when the SQL and this file disagree. Custom roles are v2.
 */

export const PERMISSIONS = [
  'accessory:checkout',
  'accessory:manage',
  'accessory:read',
  'apikey:manage',
  'asset:checkin',
  'asset:checkout',
  'asset:create',
  'asset:delete',
  'asset:label',
  'asset:read',
  'asset:transfer',
  'asset:update',
  'attachment:read',
  'attachment:write',
  'audit:read',
  'catalog:manage',
  'catalog:read',
  'company:read',
  'consumable:adjust',
  'consumable:manage',
  'consumable:read',
  'department:manage',
  'department:read',
  'export:run',
  'import:read',
  'import:run',
  'integration:manage',
  'license:manage',
  'license:read',
  'license:reveal',
  'loaner:checkout',
  'loaner:manage',
  'loaner:read',
  'location:manage',
  'location:read',
  'notification:manage',
  'organisation:manage',
  'person:manage',
  'person:read',
  'repair:manage',
  'repair:read',
  'report:read',
  'role:read',
  'search:read',
  'stocktake:manage',
  'stocktake:read',
  'user:manage',
  'user:read',
  'view:share',
  'webhook:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** `*` grants everything; `resource:*` grants every action on a resource. */
export const WILDCARD = '*';

const READ: readonly Permission[] = [
  'asset:read',
  'catalog:read',
  'location:read',
  'person:read',
  'accessory:read',
  'consumable:read',
  'loaner:read',
  'repair:read',
  'import:read',
  'attachment:read',
  'company:read',
  'search:read',
  'department:read',
  // M5-LIC (ED-66): every built-in role reads licences; the keys need license:reveal
  'license:read',
];

export interface BuiltinRole {
  key: string;
  name: string;
  /** Permission strings as stored in `app.role.permissions`. */
  permissions: readonly string[];
}

export const BUILTIN_ROLES: readonly BuiltinRole[] = [
  { key: 'tenant_admin', name: 'Administrator', permissions: [WILDCARD] },
  {
    key: 'asset_manager',
    name: 'Asset manager',
    permissions: [
      ...READ,
      'asset:create',
      'asset:update',
      'asset:delete',
      'asset:checkout',
      'asset:checkin',
      'asset:transfer',
      'asset:label',
      'catalog:manage',
      'location:manage',
      'person:manage',
      'accessory:manage',
      'accessory:checkout',
      'consumable:manage',
      'consumable:adjust',
      'loaner:manage',
      'loaner:checkout',
      'repair:manage',
      'import:run',
      'attachment:write',
      'audit:read',
      'user:read',
      'role:read',
      'view:share',
      'export:run',
      'department:manage',
      'stocktake:read',
      'stocktake:manage',
      'license:manage',
      'license:reveal',
      // M5-RPT (ED-72): the standard reports
      'report:read',
    ],
  },
  {
    key: 'technician',
    name: 'Technician',
    permissions: [
      ...READ,
      'asset:update',
      'asset:checkout',
      'asset:checkin',
      'asset:transfer',
      'asset:label',
      'accessory:checkout',
      'consumable:adjust',
      'loaner:checkout',
      'repair:manage',
      'attachment:write',
      'stocktake:read',
      'stocktake:manage',
    ],
  },
  {
    key: 'auditor',
    name: 'Auditor',
    permissions: [
      ...READ,
      'audit:read',
      'user:read',
      'role:read',
      // founder decision 2026-12-01 (ED-51): auditors run stocktakes; never a Viewer
      'stocktake:read',
      'stocktake:manage',
      // M5-RPT (ED-72): auditors read the standard reports and export them
      'report:read',
      'export:run',
    ],
  },
  { key: 'viewer', name: 'Viewer', permissions: [...READ] },
];

export const BUILTIN_ROLE_KEYS = BUILTIN_ROLES.map((r) => r.key);

/** Permissions that make a role an "administrator" for the tenant MFA policy `admins`. */
export const ADMIN_MARKER_PERMISSIONS: readonly string[] = [WILDCARD, 'user:manage'];

/**
 * Permissions a LOCATION-SCOPED role assignment never confers (M2-LOC-03, ED-26): they act on
 * tenant-wide records that a location subtree cannot bound (accounts and their roles, API keys, the
 * audit log, the shared catalogue, departments, tenant notification rules, the organisation's own name, currency and set-up guide). A scoped "Administrator"
 * is therefore a location administrator. The same permissions held through an org-wide assignment
 * work as before.
 */
export const ORG_ONLY_PERMISSIONS: readonly string[] = [
  'apikey:manage',
  'audit:read',
  'catalog:manage',
  'department:manage',
  // M5-SNIPE-05 (ED-71): connections to outside systems hold organisation credentials, and a Snipe-IT import writes
  // the whole registry (people, catalogue, licences): an org-wide Administrator only
  'integration:manage',
  // M5-LIC (ED-66): licences are organisation-wide records (seats span every site): managing them and seeing a
  // key need an org-wide assignment; READING them does not (a scoped reader sees only the seats held inside the scope)
  'license:manage',
  'license:reveal',
  'notification:manage',
  'organisation:manage',
  'role:read',
  'user:manage',
  'user:read',
  // M5-HOOK-01 (ED-74): webhook endpoints send organisation data to outside addresses and hold signing secrets
  'webhook:manage',
];
