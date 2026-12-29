import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { docsEnabled, guidesHref } from '@/lib/docs-links';
import { LanguageLinks } from './language-switcher';
import { LogoMark } from './logo-mark';

interface FooterLink {
  href: string;
  key: string;
  /** A link into the web app (not a page of this site). */
  external?: boolean;
}

const COLUMNS: { heading: string; links: FooterLink[] }[] = [
  {
    heading: 'product',
    links: [
      { href: '/features/', key: 'features' },
      { href: '/pricing/', key: 'pricing' },
      { href: '/security/', key: 'security' },
      { href: '/help/', key: 'help' },
    ],
  },
  {
    heading: 'company',
    links: [
      { href: '/contact/', key: 'contact' },
      { href: appLinks.login, key: 'common.signIn', external: true },
      { href: appLinks.signup, key: 'common.startFree', external: true },
    ],
  },
  {
    heading: 'legal',
    links: [
      { href: '/privacy/', key: 'privacy' },
      { href: '/terms/', key: 'terms' },
      { href: '/delete-account/', key: 'deleteAccount' },
    ],
  },
];

export function SiteFooter({ lang }: { lang: SiteLanguage }) {
  const { t, path } = getTranslator(lang);
  const year = new Date().getFullYear();
  const label = (key: string) => (key.includes('.') ? t(key) : t(`footer.${key}`));
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <LogoMark size={24} />
            {siteConfig.productName}
          </p>
          <p className="mt-3 text-sm text-muted">{t('common.tagline')}</p>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.heading} aria-label={t(`footer.${column.heading}`)}>
            <h2 className="text-sm font-semibold">{t(`footer.${column.heading}`)}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {column.links.map((link) => (
                <li key={link.key}>
                  {link.key === 'help' && docsEnabled() ? (
                    <a href={guidesHref(lang)} className="text-sm text-muted hover:text-text">
                      {t('header.docs')}
                    </a>
                  ) : link.external ? (
                    <a href={link.href} className="text-sm text-muted hover:text-text">
                      {label(link.key)}
                    </a>
                  ) : (
                    <Link href={path(link.href)} className="text-sm text-muted hover:text-text">
                      {label(link.key)}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="text-sm text-muted">
            <p data-testid="copyright">
              {t('footer.copyright', { year, company: siteConfig.companyName })}
            </p>
            {siteConfig.companyCin ? (
              <p data-testid="company-cin">{t('footer.cin', { cin: siteConfig.companyCin })}</p>
            ) : null}
          </div>
          <LanguageLinks lang={lang} label={t('language.label')} />
        </div>
      </div>
    </footer>
  );
}
