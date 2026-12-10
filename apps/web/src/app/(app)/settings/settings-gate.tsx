'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { normalizePathname, SETTINGS_PERMISSIONS } from '@/components/app-shell/nav-config';
import { RequirePermission } from '@/components/auth/access-denied';
import { isSettingsSection, type SettingsSection } from '@/lib/routes';

/** Permission each settings page needs; anything not listed falls back to catalogue management. */
export const SECTION_PERMISSION: Record<SettingsSection, string | readonly string[]> = {
  organisation: SETTINGS_PERMISSIONS,
  // M4-TOPS-03 (ED-60): organisation-wide Administrators only
  setup: 'organisation:manage',
  users: 'user:read',
  categories: 'catalog:manage',
  models: 'catalog:manage',
  manufacturers: 'catalog:manage',
  fields: 'catalog:manage',
  status: 'catalog:manage',
  tags: 'catalog:manage',
  vendors: 'catalog:manage',
  // everybody who can read departments sees the page; writing needs department:manage
  departments: 'department:read',
  notifications: 'notification:manage',
  // M4-SHA-02: organisation-wide Administrators only (a location administrator never has it)
  'data-export': 'organisation:manage',
  // M5-AUD-01 (ED-73): Administrators, Asset managers and Auditors (organisation-wide only)
  'audit-log': 'audit:read',
  // M5-HOOK (ED-74): Administrators only, organisation-wide (also guards /settings/webhooks/view)
  webhooks: 'webhook:manage',
  // M5-API-01 (ED-75): Administrators only, organisation-wide
  'api-keys': 'apikey:manage',
  // M6-BILL-02 (ED-77): organisation-wide Administrators only
  plan: 'organisation:manage',
  // M6-TOPS-04 (ED-82): organisation-wide Administrators only (never a support session)
  'support-access': 'organisation:manage',
};

/** Shows the 403 screen (WEB-24) instead of a settings page the user's role cannot open. */
export function SettingsGate({ children }: { children: ReactNode }) {
  const pathname = normalizePathname(usePathname());
  const section = pathname.split('/')[2] ?? '';
  const permission = isSettingsSection(section)
    ? SECTION_PERMISSION[section]
    : SETTINGS_PERMISSIONS;
  return <RequirePermission permission={permission}>{children}</RequirePermission>;
}
