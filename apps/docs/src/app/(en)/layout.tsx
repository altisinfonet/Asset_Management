import type { ReactNode } from 'react';
import { DocsShell, docsViewport, layoutMetadata } from '@/components/shell';

/** The root layout of the English pages (no prefix: `/`, `/guides/`...). The other languages: app/[lang]. */
export const metadata = layoutMetadata('en');
export const viewport = docsViewport;

export default function EnglishLayout({ children }: { children: ReactNode }) {
  return <DocsShell lang="en">{children}</DocsShell>;
}
