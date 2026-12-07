'use client';

import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect } from 'react';
import { normalizePathname } from './nav-config';

/** The last breadcrumb a detail page names itself, for the path it was set on. */
export interface DetailCrumb {
  path: string;
  label: string;
}

/**
 * Set by the app shell: a detail page gives its own breadcrumb a name (the asset tag on an asset's
 * page, AT-044). Outside the shell (unit tests) it does nothing.
 */
export const BreadcrumbLabelContext = createContext<(crumb: DetailCrumb | null) => void>(() => {});

/** A detail page names its last breadcrumb ("Assets > LAP00040" instead of "Assets > Asset"). */
export function useBreadcrumbLabel(label: string | undefined): void {
  const setCrumb = useContext(BreadcrumbLabelContext);
  const pathname = normalizePathname(usePathname());
  useEffect(() => {
    if (!label) return;
    setCrumb({ path: pathname, label });
    return () => setCrumb(null);
  }, [label, pathname, setCrumb]);
}
