import { RECENT_STORAGE_KEY } from '@/lib/recent-items';
import { LIST_LAYOUT_KEY } from '@/lib/registry/asset-view';

/**
 * Switch organisation (M4-TOPS-02, ED-59): what the browser forgets when the person moves to another
 * organisation, and how the other tabs of this browser hear about it.
 *
 * The switch itself replaces the session cookie (`POST /v1/auth/switch`); the tab that switched then
 * loads the app again from `/` (a full page load), so no query cache, ETag, form draft, scan panel or
 * other in-memory state of the previous organisation survives. What this browser keeps in its own
 * storage about the previous organisation is removed here: the command palette's recent assets, the
 * loaner desk's pool, the asset list's columns (custom field keys, AT-024) and the stocktake count plans. Preferences that are not organisation data (theme,
 * sidebar, label template choice) stay.
 */

/** localStorage keys holding the current organisation's ids or asset tags. */
export const ORGANISATION_LOCAL_KEYS = [
  RECENT_STORAGE_KEY,
  'at-loaner-desk-pool',
  LIST_LAYOUT_KEY,
] as const;
/** sessionStorage key prefixes holding the current organisation's data (stocktake count plans). */
export const ORGANISATION_SESSION_PREFIXES = ['at-stocktake-plan:'] as const;
/** Written by the tab that switched; every other tab of the browser hears it (`storage` event). */
export const SWITCH_SIGNAL_KEY = 'at-organisation-switched';

export function forgetOrganisationData(): void {
  try {
    for (const key of ORGANISATION_LOCAL_KEYS) window.localStorage.removeItem(key);
  } catch {
    // storage unavailable: nothing was kept there either
  }
  try {
    const store = window.sessionStorage;
    const doomed: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key && ORGANISATION_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        doomed.push(key);
      }
    }
    for (const key of doomed) store.removeItem(key);
  } catch {
    // ignore
  }
}

/** Tell the other tabs of this browser that the session now belongs to another organisation. */
export function announceSwitch(slug: string): void {
  try {
    window.localStorage.setItem(SWITCH_SIGNAL_KEY, `${slug} ${Date.now()}`);
  } catch {
    // storage unavailable: the other tabs find out on their next request (their CSRF token is dead)
  }
}

/**
 * Another tab switched organisation: this tab's screen shows the previous organisation and its CSRF
 * token belongs to the ended session. `onSwitched` reloads the app (the shell passes it).
 */
export function onSwitchedElsewhere(onSwitched: () => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === SWITCH_SIGNAL_KEY && event.newValue) onSwitched();
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

/** Load the app again at the dashboard, replacing the current history entry (Back must not return to the old organisation's page). */
export function reloadAtDashboard(): void {
  window.location.replace('/');
}
