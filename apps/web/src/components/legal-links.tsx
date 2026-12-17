'use client';

import { useI18n } from '@/i18n';
import { cn } from '@/lib/cn';
import { legalUrl, type LegalPage } from '@/lib/legal';

const PAGES: readonly LegalPage[] = ['terms', 'privacy'];

/**
 * Links to the Terms of Service and the Privacy policy on the public website, opening in a new tab (0.8.5, lawyer
 * brief F-6): the sign-in page's footer, the Help page and the account menu.
 */
export function LegalLinks({
  className,
  linkClassName,
}: {
  className?: string;
  linkClassName?: string;
}) {
  const { t, language } = useI18n();
  return (
    <ul className={cn('flex flex-wrap gap-x-4 gap-y-1', className)} data-testid="legal-links">
      {PAGES.map((page) => (
        <li key={page}>
          <a
            href={legalUrl(page, language)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'inline-flex min-h-6 items-center underline underline-offset-2',
              linkClassName,
            )}
          >
            {t(page === 'terms' ? 'legal.terms' : 'legal.privacy')}
            <span className="sr-only"> {t('legal.newTab')}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
