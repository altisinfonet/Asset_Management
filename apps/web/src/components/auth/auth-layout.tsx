'use client';

import { Package } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ThemeToggle } from '@/components/app-shell/theme-toggle';
import { LanguageSwitcher } from '@/components/auth/language-switcher';
import { PageTitle } from '@/components/page-title';
import { LogoImage, useServiceLogo } from '@/components/service-logo';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * Frame for every screen that is shown before sign-in (and for the forced MFA enrolment):
 * the theme toggle in the corner, then the brand and one card, centred in the viewport with a
 * little more room below than above (wireframe WEB-01). The backdrop is a soft primary glow and
 * a faint dot grid (`.auth-backdrop` in globals.css). No application navigation here, because
 * these screens work without a session. The operator's logo stands in for the product's mark (ED-101), on the
 * operator console's sign-in too (founder 2026-12-21).
 */
export function AuthLayout({
  children,
  languageSwitcher = true,
}: {
  children: ReactNode;
  /** Off where the page's language is fixed (the receiver's link speaks the organisation's). */
  languageSwitcher?: boolean;
}) {
  const t = useT();
  const logo = useServiceLogo();
  return (
    <div className="auth-backdrop flex min-h-dvh flex-col">
      <header className="flex items-center justify-end gap-2 px-3 py-3 sm:px-6 sm:py-4">
        {languageSwitcher ? <LanguageSwitcher /> : null}
        <ThemeToggle />
      </header>
      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pt-2 pb-16 sm:pb-[12vh]"
      >
        <div className="flex flex-col items-center gap-3">
          {logo ? (
            <LogoImage logo={logo} className="max-h-16 max-w-60" />
          ) : (
            <span
              aria-hidden
              className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-on shadow-md"
            >
              <Package className="size-6" />
            </span>
          )}
          <span className="text-lg font-semibold tracking-tight">{t('app.name')}</span>
        </div>
        {children}
      </main>
    </div>
  );
}

export interface AuthCardProps {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Wider card (QR code and recovery codes). */
  wide?: boolean;
  /**
   * Move focus to the heading when the card appears. Use it for steps the user reaches after
   * an action (next step, success, error panel) so screen readers announce the new context;
   * not for the first card of a page load.
   */
  focusHeading?: boolean;
  className?: string;
}

/** One card with the page `h1`. Sets the document title too. */
export function AuthCard({
  title,
  description,
  children,
  wide = false,
  focusHeading = false,
  className,
}: AuthCardProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus();
  }, [focusHeading]);

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex w-full flex-col gap-5 rounded-xl border border-border bg-surface p-6 shadow-lg sm:p-8',
        // in px: the root font size is 14 px, so rem-based widths would come out narrower
        wide ? 'max-w-[544px]' : 'max-w-[400px]',
        className,
      )}
    >
      <PageTitle title={title} />
      <div className="flex flex-col gap-1.5">
        <h1
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
        {description ? <p className="text-base text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * Text-style link or button for the secondary actions of the auth cards ("Forgot password?",
 * "Use a recovery code", "Back to sign in"): no button padding, so it lines up with the text
 * around it, and at least 24px tall (WCAG 2.5.8 target size).
 */
export const authLinkClass =
  'inline-flex min-h-6 items-center gap-1.5 rounded-sm text-sm font-medium text-primary-text underline decoration-primary-text/40 underline-offset-4 transition-colors hover:decoration-primary-text';

/** The secondary actions under a card's form: one centred row below a full-width divider. */
export function AuthCardFooter({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-6 -mb-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-border px-6 pt-4 sm:-mx-8 sm:-mb-4 sm:px-8">
      {children}
    </div>
  );
}
