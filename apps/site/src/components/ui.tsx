import type { ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-on hover:bg-primary-hover',
  secondary: 'border border-border-strong bg-surface text-text hover:bg-sunken',
  ghost: 'text-text hover:bg-sunken',
};

/** Classes of a button-looking link. */
export function buttonClass(variant: ButtonVariant = 'primary', size: 'md' | 'lg' = 'md'): string {
  const sizing = size === 'lg' ? 'h-12 px-6 text-md' : 'h-10 px-4 text-base';
  return `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors ${sizing} ${VARIANTS[variant]}`;
}

/** A centred content column. */
export function Container({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`mx-auto w-full max-w-6xl px-4 sm:px-6 ${className}`}>{children}</div>;
}

/** The title block at the top of an inner page. */
export function PageHeader({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="hero-glow border-b border-border">
      <Container className="py-12 sm:py-16">
        {eyebrow ? (
          <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="mt-2 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
          {title}
        </h1>
        {lead ? <p className="mt-4 max-w-2xl text-lg text-muted">{lead}</p> : null}
        {children}
      </Container>
    </div>
  );
}

/** A banner that marks a page as a draft for the lawyer (`marker`: "DRAFT FOR THE LAWYER." in the page's language). */
export function DraftBanner({ marker, children }: { marker: string; children: ReactNode }) {
  return (
    <div
      role="note"
      data-testid="draft-banner"
      className="border-b border-warning bg-warning-subtle text-warning-text"
    >
      <Container className="py-3 text-base">
        <strong className="font-semibold">{marker}</strong> {children}
      </Container>
    </div>
  );
}

/** A check mark for feature lists. */
export function Check() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
      className="mt-0.5 shrink-0 text-primary"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}
