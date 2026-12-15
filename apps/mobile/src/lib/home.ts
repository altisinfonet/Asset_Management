import { t } from '@/i18n';

/**
 * The role-aware home (M3-MOB-05, wireframe MOB-02 / navigation map): which actions a signed-in person
 * sees. An action is hidden when the person's permissions can never use it (design system section 8:
 * hide what a role can never do). Scan a label works since 0.3.2; Check out, Check in and Transfer since
 * 0.3.3 (they open the scanner, then the card's sheet); Loaner pool and Repairs since 0.3.4 (the pools'
 * quick flows; the scanner, then the card's repair sheet); Stocktake since 0.3.5 (the sessions, MOB-06).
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
 * `needs`: every one of these; `needsAny`: at least one of these as well. A stocktake records found,
 * missing and misplaced assets, a change to the records, so it needs the stocktake's own permission
 * `stocktake:manage` (M3-STK-01): Technician, Asset manager, Auditor and Administrator hold it, the
 * read-only Viewer never does (founder decision 2026-12-01). The server enforces the same rule.
 */
const ACTIONS: Array<HomeAction & { needs: string[]; needsAny?: string[] }> = [
  {
    key: 'scan',
    get title() {
      return t('home.actions.scan.title');
    },
    get subtitle() {
      return t('home.actions.scan.subtitle');
    },
    arrives: '0.3.2',
    needs: ['asset:read'],
  },
  {
    key: 'checkout',
    get title() {
      return t('home.actions.checkout.title');
    },
    get subtitle() {
      return t('home.actions.checkout.subtitle');
    },
    arrives: '0.3.3',
    needs: ['asset:checkout'],
  },
  {
    key: 'checkin',
    get title() {
      return t('home.actions.checkin.title');
    },
    get subtitle() {
      return t('home.actions.checkin.subtitle');
    },
    arrives: '0.3.3',
    needs: ['asset:checkin'],
  },
  {
    key: 'transfer',
    get title() {
      return t('home.actions.transfer.title');
    },
    get subtitle() {
      return t('home.actions.transfer.subtitle');
    },
    arrives: '0.3.3',
    needs: ['asset:transfer'],
  },
  {
    key: 'loaners',
    get title() {
      return t('home.actions.loaners.title');
    },
    get subtitle() {
      return t('home.actions.loaners.subtitle');
    },
    arrives: '0.3.4',
    needs: ['loaner:checkout'],
  },
  {
    key: 'repairs',
    get title() {
      return t('home.actions.repairs.title');
    },
    get subtitle() {
      return t('home.actions.repairs.subtitle');
    },
    arrives: '0.3.4',
    needs: ['repair:manage'],
  },
  {
    key: 'stocktake',
    get title() {
      return t('home.actions.stocktake.title');
    },
    get subtitle() {
      return t('home.actions.stocktake.subtitle');
    },
    arrives: '0.3.5',
    needs: ['stocktake:manage'],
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
  'stocktake',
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
  if (permissions.includes('*')) return t('home.role.administrator');
  if (can(permissions, 'asset:create')) return t('home.role.assetManager');
  if (can(permissions, 'asset:checkout')) return t('home.role.technician');
  if (can(permissions, 'asset:read')) return t('home.role.viewer');
  return t('home.role.signedIn');
}
