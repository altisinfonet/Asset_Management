import type { ReactNode } from 'react';
import { DocsShell, docsViewport, layoutMetadata } from '@/components/shell';
import { asLanguage, langStaticParams, type LangParams } from '@/i18n/route';

/**
 * The root layout of the pages in a language other than English (`/hi/`, `/es/`, `/fr/`, `/de/`, `/ar/`, `/bn/`): the same
 * pages as app/(en), with `<html lang dir>` of the language. Only the site's languages are built (static export).
 */
export const dynamicParams = false;
export const generateStaticParams = langStaticParams;
export const viewport = docsViewport;

export async function generateMetadata({ params }: LangParams) {
  return layoutMetadata(asLanguage((await params).lang));
}

export default async function LanguageLayout({
  children,
  params,
}: LangParams & { children: ReactNode }) {
  return <DocsShell lang={asLanguage((await params).lang)}>{children}</DocsShell>;
}
