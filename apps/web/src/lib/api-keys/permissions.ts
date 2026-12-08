/**
 * The permissions an API key can hold (M5-API-01, ED-75), grouped by area for the permission picker.
 * The catalogue is the API's (`x-permission` values of the contract) without `apikey:manage`, which a
 * key never holds. Each permission has a plain label in `apiKeys.perm.<resource>.<action>` and each
 * area a heading in `apiKeys.areas.<area>`.
 */
export type PermissionArea =
  | 'assets'
  | 'people'
  | 'locations'
  | 'stock'
  | 'loans'
  | 'repairs'
  | 'stocktakes'
  | 'licenses'
  | 'reports'
  | 'catalogue'
  | 'imports'
  | 'organisation';

export const PERMISSION_AREAS: ReadonlyArray<{ area: PermissionArea; permissions: string[] }> = [
  {
    area: 'assets',
    permissions: [
      'asset:read',
      'asset:create',
      'asset:update',
      'asset:delete',
      'asset:checkout',
      'asset:checkin',
      'asset:transfer',
      'asset:label',
      'attachment:read',
      'attachment:write',
      'search:read',
    ],
  },
  {
    area: 'people',
    permissions: [
      'person:read',
      'person:manage',
      'department:read',
      'department:manage',
      'user:read',
      'user:manage',
      'role:read',
    ],
  },
  { area: 'locations', permissions: ['location:read', 'location:manage'] },
  {
    area: 'stock',
    permissions: [
      'accessory:read',
      'accessory:manage',
      'accessory:checkout',
      'consumable:read',
      'consumable:manage',
      'consumable:adjust',
    ],
  },
  { area: 'loans', permissions: ['loaner:read', 'loaner:manage', 'loaner:checkout'] },
  { area: 'repairs', permissions: ['repair:read', 'repair:manage'] },
  { area: 'stocktakes', permissions: ['stocktake:read', 'stocktake:manage'] },
  { area: 'licenses', permissions: ['license:read', 'license:manage', 'license:reveal'] },
  { area: 'reports', permissions: ['report:read', 'export:run', 'audit:read'] },
  { area: 'catalogue', permissions: ['catalog:read', 'catalog:manage', 'company:read'] },
  { area: 'imports', permissions: ['import:read', 'import:run', 'integration:manage'] },
  {
    area: 'organisation',
    permissions: ['organisation:manage', 'notification:manage', 'view:share', 'webhook:manage'],
  },
];

/** Every permission a key can hold, in the picker's order. */
export const KEY_PERMISSIONS: readonly string[] = PERMISSION_AREAS.flatMap((a) => a.permissions);

/** The area a permission is listed under (unknown ones: none). */
export function permissionArea(permission: string): PermissionArea | null {
  return PERMISSION_AREAS.find((a) => a.permissions.includes(permission))?.area ?? null;
}

/** The message key of a permission's plain label (`asset:checkout` -> `apiKeys.perm.asset.checkout`). */
export function permissionLabelKey(permission: string): string {
  const [resource, action] = permission.split(':');
  return `apiKeys.perm.${resource}.${action}`;
}

export type PresetId = 'readOnly' | 'custodian';

/** The presets of the picker, cut down to what the person holds. */
export function presetPermissions(preset: PresetId, held: readonly string[]): string[] {
  const wanted =
    preset === 'readOnly'
      ? KEY_PERMISSIONS.filter((p) => p.endsWith(':read'))
      : [
          'asset:read',
          'asset:checkout',
          'asset:checkin',
          'person:read',
          'location:read',
          'search:read',
        ];
  return wanted.filter((p) => held.includes(p));
}
