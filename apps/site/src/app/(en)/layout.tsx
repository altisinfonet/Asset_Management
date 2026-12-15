import type { ReactNode } from 'react';
import { layoutMetadata, SiteShell, siteViewport } from '@/components/site-shell';

/** The root layout of the English pages (no prefix: `/`, `/pricing/`...). The other languages: app/[lang]. */
export const metadata = layoutMetadata('en');
export const viewport = siteViewport;

export default function EnglishLayout({ children }: { children: ReactNode }) {
  return <SiteShell lang="en">{children}</SiteShell>;
}
