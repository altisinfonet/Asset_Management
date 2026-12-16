'use client';

import { useEffect } from 'react';

/**
 * Makes the copy buttons of the code blocks work (src/lib/markdown.ts renders them into the static HTML): one click
 * listener for the whole page. The button says "Copied" for two seconds and an `aria-live` region announces it.
 */
export function PageEnhancements() {
  useEffect(() => {
    const onClick = async (event: MouseEvent) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-copy]',
      );
      if (!button) return;
      const code = button.parentElement?.querySelector('pre code')?.textContent ?? '';
      try {
        await navigator.clipboard.writeText(code.replace(/\n$/, ''));
      } catch {
        return; // no clipboard access (an old browser or an insecure origin): the text stays selectable
      }
      const label = button.textContent ?? '';
      button.textContent = button.dataset.copied ?? label;
      button.setAttribute('data-done', '');
      const live = document.getElementById('copy-status');
      if (live) live.textContent = button.dataset.copied ?? '';
      window.setTimeout(() => {
        button.textContent = label;
        button.removeAttribute('data-done');
        if (live) live.textContent = '';
      }, 2000);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  return <span id="copy-status" className="sr-only" aria-live="polite" />;
}
