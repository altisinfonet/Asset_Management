'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * True once the element has come near the viewport, or at the latest `deferMs` after the first paint
 * (and from then on): the dashboard widgets start their request when they are about to be seen, and
 * the ones further down follow once the page's own requests have had their turn, so a widget is never
 * left as a placeholder. Without `IntersectionObserver` (old browsers, tests) it is true right after
 * the first paint.
 */
export function useInView<T extends Element>({
  rootMargin = '200px',
  deferMs = 1000,
}: { rootMargin?: string; deferMs?: number } = {}) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      const id = window.setTimeout(() => setSeen(true), 0);
      return () => window.clearTimeout(id);
    }
    const timer = window.setTimeout(() => setSeen(true), deferMs);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin },
    );
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [seen, rootMargin, deferMs]);
  return { ref, seen };
}
