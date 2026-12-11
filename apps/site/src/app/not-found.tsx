import type { Metadata } from 'next';
import Link from 'next/link';
import { Container, buttonClass } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <Container className="flex flex-col items-start py-24">
      <p className="text-sm font-semibold uppercase tracking-wide text-primary-text">404</p>
      <h1
        className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl"
        data-testid="not-found"
      >
        Page not found
      </h1>
      <p className="mt-4 max-w-xl text-lg text-muted">
        The page you asked for does not exist or has moved.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className={buttonClass('primary')}>
          Go to the home page
        </Link>
        <Link href="/help/" className={buttonClass('secondary')}>
          Open the guides
        </Link>
      </div>
    </Container>
  );
}
