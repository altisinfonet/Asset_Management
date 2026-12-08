'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import {
  EXPORT_PERMISSION,
  EXPORT_READ_PERMISSION,
  type ExportFormat,
  type ExportResource,
} from '@/lib/exports/api';
import { ExportDialog } from './export-dialog';

/**
 * "Export CSV" of a list (people, locations), or "Export CSV / XLSX" of a standard report (M5-RPT-02):
 * only for someone who may run exports AND read the list, which is what the API checks too. Opening
 * the dialog starts the export.
 */
export function ExportButton({
  resource,
  query,
  size = 'md',
  label,
  format = 'csv',
  columns,
  disabled,
}: {
  resource: ExportResource;
  /** The query of the list as it is shown now (paging and presentation members are left out). */
  query: object;
  size?: 'sm' | 'md';
  /** The button text (default "Export CSV", or "Export XLSX"). */
  label?: string;
  format?: ExportFormat;
  /** The report columns to write (report exports only). */
  columns?: readonly string[];
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can(EXPORT_PERMISSION) || !can(EXPORT_READ_PERMISSION[resource])) return null;
  return (
    <>
      <Button
        size={size === 'sm' ? 'sm' : undefined}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <Download aria-hidden className="size-4" />
        {label ?? t(format === 'xlsx' ? 'exports.buttonXlsx' : 'exports.button')}
      </Button>
      <ExportDialog
        open={open}
        onOpenChange={setOpen}
        resource={resource}
        query={query}
        format={format}
        columns={columns}
      />
    </>
  );
}
