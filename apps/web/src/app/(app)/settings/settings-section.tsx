'use client';

import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import type { SettingsSection } from '@/lib/routes';
import { ApiKeysScreen } from './api-keys-screen';
import { AuditLogScreen } from './audit-log-screen';
import { CategoriesScreen } from './categories-screen';
import { DataExportScreen } from './data-export-screen';
import {
  ManufacturersScreen,
  ModelsScreen,
  StatusLabelsScreen,
  TagNumberingScreen,
  VendorsScreen,
} from './catalog-screens';
import { DepartmentsScreen } from './departments-screen';
import { FieldsScreen } from './fields-screen';
import { NotificationRulesScreen } from './notification-rules-screen';
import { OrganisationScreen } from './organisation-screen';
import { PlanScreen } from './plan-screen';
import { SetupScreen } from './setup-screen';
import { SupportAccessScreen } from './support-access-screen';
import { UsersScreen } from './users-screen';
import { WebhooksScreen } from './webhooks-screen';

/** The body of a settings page: each section has its own screen. */
export function SettingsSectionScreen({ section }: { section: SettingsSection }) {
  return (
    <Suspense fallback={<Skeleton className="h-40 w-full" />}>
      {section === 'categories' ? (
        <CategoriesScreen />
      ) : section === 'fields' ? (
        <FieldsScreen />
      ) : section === 'models' ? (
        <ModelsScreen />
      ) : section === 'manufacturers' ? (
        <ManufacturersScreen />
      ) : section === 'status' ? (
        <StatusLabelsScreen />
      ) : section === 'tags' ? (
        <TagNumberingScreen />
      ) : section === 'vendors' ? (
        <VendorsScreen />
      ) : section === 'users' ? (
        <UsersScreen />
      ) : section === 'departments' ? (
        <DepartmentsScreen />
      ) : section === 'notifications' ? (
        <NotificationRulesScreen />
      ) : section === 'setup' ? (
        <SetupScreen />
      ) : section === 'data-export' ? (
        <DataExportScreen />
      ) : section === 'audit-log' ? (
        <AuditLogScreen />
      ) : section === 'webhooks' ? (
        <WebhooksScreen />
      ) : section === 'api-keys' ? (
        <ApiKeysScreen />
      ) : section === 'plan' ? (
        <PlanScreen />
      ) : section === 'support-access' ? (
        <SupportAccessScreen />
      ) : (
        <OrganisationScreen />
      )}
    </Suspense>
  );
}
