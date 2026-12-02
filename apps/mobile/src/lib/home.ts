/**
 * The role-aware home (M3-MOB-05, wireframe MOB-02 / navigation map): which actions a signed-in person
 * sees. An action is hidden when the person's permissions can never use it (design system section 8:
 * hide what a role can never do). Scan a label works since 0.3.2; Check out, Check in and Transfer since
 * 0.3.3 (they open the scanner, then the card's sheet); Loaner pool and Repairs since 0.3.4 (the pools'
 * quick flows; the scanner, then the card's repair sheet); Stocktake is shown, disabled, with the release
 * that brings it.
 */
export interface HomeAction {
  key: 'scan' | 'checkout' | 'checkin' | 'transfer' | 'stocktake' | 'repairs' | 'loaners';
  title: string;
  /** What it will do, or when it arrives. */
  subtitle: string;
  /** The release that brings the flow (the entry is shown now, disabled, so the home looks final). */
  arrives: string;
}

/**
 * `needs`: every one of these; `needsAny`: at least one of these as well. A stocktake records counts, so
 * besides reading assets and locations it needs a role that changes assets or audits them (technician,
 * asset manager, auditor); the read-only Viewer (who also has `location:read`) does not see it. The
 * stocktake's own permission arrives with the flow (M3-STK).
 */
const ACTIONS: Array<HomeAction & { needs: string[]; needsAny?: string[] }> = [
  {
    key: 'scan',
    title: 'Scan a label',
    subtitle: 'Look up an asset by its QR code or barcode',
    arrives: '0.3.2',
    needs: ['asset:read'],
  },
  {
    key: 'checkout',
    title: 'Check out',
    subtitle: 'Hand a device to a person or a place',
    arrives: '0.3.3',
    needs: ['asset:checkout'],
  },
  {
    key: 'checkin',
    title: 'Check in',
    subtitle: 'Take a device back',
    arrives: '0.3.3',
    needs: ['asset:checkin'],
  },
  {
    key: 'transfer',
    title: 'Transfer',
    subtitle: 'Hand a device straight to someone else',
    arrives: '0.3.3',
    needs: ['asset:transfer'],
  },
  {
    key: 'loaners',
    title: 'Loaner pool',
    subtitle: 'Quick loans and returns',
    arrives: '0.3.4',
    needs: ['loaner:checkout'],
  },
  {
    key: 'repairs',
    title: 'Repairs',
    subtitle: 'Log a repair from the field',
    arrives: '0.3.4',
    needs: ['repair:manage'],
  },
  {
    key: 'stocktake',
    title: 'Stocktake',
    subtitle: 'Audit a room by scanning',
    arrives: '0.3.5',
    needs: ['asset:read', 'location:read'],
    needsAny: ['asset:update', 'audit:read'],
  },
];

/** `*` grants everything; `resource:*` grants every action on a resource (as on the server). */
export function can(permissions: readonly string[], needed: string): boolean {
  if (permissions.includes('*') || permissions.includes(needed)) return true;
  const [resource] = needed.split(':');
  return permissions.includes(`${resource}:*`);
}

/** The entries that work now (the rest say which release brings them). */
export const ACTIVE_ACTIONS: ReadonlyArray<HomeAction['key']> = [
  'scan',
  'checkout',
  'checkin',
  'transfer',
  'loaners',
  'repairs',
];

export function homeActions(permissions: readonly string[]): HomeAction[] {
  return ACTIONS.filter(
    (a) =>
      a.needs.every((p) => can(permissions, p)) &&
      (!a.needsAny || a.needsAny.some((p) => can(permissions, p))),
  ).map(({ needs: _needs, needsAny: _needsAny, ...action }) => action);
}

/** A friendly role line for the home header ("Technician", "Asset Manager"...). */
export function roleLabel(permissions: readonly string[]): string {
  if (permissions.includes('*')) return 'Administrator';
  if (can(permissions, 'asset:create')) return 'Asset manager';
  if (can(permissions, 'asset:checkout')) return 'Technician';
  if (can(permissions, 'asset:read')) return 'Viewer';
  return 'Signed in';
}
