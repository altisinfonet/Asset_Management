import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { LogoMark } from './logo-mark';

const COLUMNS = [
  {
    heading: 'Product',
    links: [
      { href: '/features/', label: 'Features' },
      { href: '/pricing/', label: 'Pricing' },
      { href: '/security/', label: 'Security and privacy' },
      { href: '/help/', label: 'Help and guides' },
    ],
  },
  {
    heading: 'Company',
    links: [
      { href: '/contact/', label: 'Contact' },
      { href: appLinks.login, label: 'Sign in', external: true },
      { href: appLinks.signup, label: 'Start free', external: true },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { href: '/privacy/', label: 'Privacy policy' },
      { href: '/terms/', label: 'Terms of service' },
      { href: '/delete-account/', label: 'Delete your account' },
    ],
  },
] as const;

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <LogoMark size={24} />
            {siteConfig.productName}
          </p>
          <p className="mt-3 text-sm text-muted">{siteConfig.tagline}</p>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.heading} aria-label={column.heading}>
            <h2 className="text-sm font-semibold">{column.heading}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {column.links.map((link) => (
                <li key={link.href}>
                  {'external' in link ? (
                    <a href={link.href} className="text-sm text-muted hover:text-text">
                      {link.label}
                    </a>
                  ) : (
                    <Link href={link.href} className="text-sm text-muted hover:text-text">
                      {link.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-border">
        <p
          className="mx-auto max-w-6xl px-4 py-6 text-sm text-muted sm:px-6"
          data-testid="copyright"
        >
          © {year} {siteConfig.companyName}. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
