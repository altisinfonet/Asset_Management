import { routes } from '@/lib/routes';

/**
 * Where an audit entry's record opens (the drill-through of the audit log, M5-AUD-01): only for the
 * kinds of record that have a page, and only while the record still exists (the API then gives its
 * name). Settings-like records open their settings page.
 */
export function entityHref(entityType: string, entityId: string | null | undefined): string | null {
  if (!entityId) return null;
  switch (entityType) {
    case 'asset':
      return routes.assetView(entityId);
    case 'person':
      return routes.personView(entityId);
    case 'location':
      return routes.locations(entityId);
    case 'license':
      return routes.licenseView(entityId);
    case 'accessory':
    case 'consumable':
      return routes.stockView(entityType, entityId);
    case 'model':
      return routes.stockModel(entityId);
    case 'loaner_pool':
      return routes.loanerPool(entityId);
    case 'stocktake':
      return routes.stocktake(entityId);
    case 'repair':
    case 'maintenance_record':
      return routes.repairs(entityId);
    case 'import_job':
      return routes.importJob(entityId);
    case 'snipeit_run':
      return routes.snipeitRun(entityId);
    case 'user':
      return routes.settings('users');
    case 'department':
      return routes.settings('departments');
    case 'category':
      return routes.settings('categories');
    case 'manufacturer':
      return routes.settings('manufacturers');
    case 'vendor':
      return routes.settings('vendors');
    case 'status_label':
      return routes.settings('status');
    case 'custom_field':
      return routes.settings('fields');
    default:
      return null;
  }
}

/** `asset.checked_out` -> `Asset checked out`, `tenant_settings` -> `Tenant settings`. */
export function humanise(value: string): string {
  // the screens say "licence" (British spelling) where the API's names say `license`
  const text = value
    .replace(/[._]+/g, ' ')
    .replace(/\blicense\b/g, 'licence')
    .trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : value;
}

/** The first 8 characters of an id, for a record without a name. */
export const shortId = (id: string): string => id.slice(0, 8);
