import type { ReactNode } from 'react';
import { layoutMetadata, SiteShell, siteViewport } from '@/components/site-shell';
import { asLanguage, langStaticParams, type LangParams } from '@/i18n/route';

/**
 * The root layout of the pages in a language other than English (`/hi/`, `/es/`, `/fr/`, `/de/`, `/ar/`, `/bn/`): the same pages as
 * app/(en), with `<html lang>` of the language. Only the site's languages are built (static export).
 */
export const dynamicParams = false;
export const generateStaticParams = langStaticParams;
export const viewport = siteViewport;

export async function generateMetadata({ params }: LangParams) {
  return layoutMetadata(asLanguage((await params).lang));
}

export default async function LanguageLayout({
  children,
  params,
}: LangParams & { children: ReactNode }) {
  return <SiteShell lang={asLanguage((await params).lang)}>{children}</SiteShell>;
}
