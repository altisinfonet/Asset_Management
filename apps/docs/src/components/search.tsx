'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';

/** The search dialog's texts in the page's language. */
export interface SearchLabels {
  button: string;
  shortcut: string;
  dialogTitle: string;
  placeholder: string;
  close: string;
  loading: string;
  empty: string;
  hint: string;
  unavailable: string;
  results: string;
}

interface PagefindSubResult {
  title: string;
  url: string;
  excerpt: string;
}

interface PagefindData {
  url: string;
  excerpt: string;
  meta: { title?: string };
  sub_results?: PagefindSubResult[];
}

interface Pagefind {
  options: (options: Record<string, unknown>) => Promise<void>;
  debouncedSearch: (
    query: string,
    options?: Record<string, unknown>,
    ms?: number,
  ) => Promise<{ results: { data: () => Promise<PagefindData> }[] } | null>;
}

export interface SearchHit {
  url: string;
  title: string;
  excerpt: string;
  sections: PagefindSubResult[];
}

let loading: Promise<Pagefind | null> | null = null;

/**
 * The Pagefind index of the built site (`/pagefind/pagefind.js`, written by scripts/build-search-index.mjs after
 * `next build`). It picks the index of the page's `<html lang>`. Null in `next dev` (no index there).
 */
function loadPagefind(): Promise<Pagefind | null> {
  loading ??= (async () => {
    try {
      const url = '/pagefind/pagefind.js';
      const mod = (await import(
        /* webpackIgnore: true */ /* turbopackIgnore: true */ url
      )) as Pagefind;
      await mod.options({ excerptLength: 24 });
      return mod;
    } catch {
      return null;
    }
  })();
  return loading;
}

/** Pagefind's URLs end in `/index.html` on some hosts' indexes; the site links directories. */
function cleanUrl(url: string): string {
  return url.replace(/index\.html(#|$)/, '$1');
}

/**
 * The header's Search button and its dialog: full-text search over the guides, the developer pages, the changelog
 * and the list of API operations, on a static host (Pagefind). Opens with the button, `/` or Ctrl K (Cmd K).
 */
export function Search({ labels }: { labels: SearchLabels }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  /** The last answer: its query and the hits (null: search is not available here). */
  const [answer, setAnswer] = useState<{ query: string; hits: SearchHit[] | null } | null>(null);
  const titleId = useId();
  const listId = useId();

  const open = useCallback(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    d.showModal();
    input.current?.select();
    void loadPagefind();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        open();
      } else if (
        event.key === '/' &&
        !typing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const q = query.trim();
  // what the list shows is derived from the query and the last answer (no state set in the effect's body)
  const hits = q.length >= 2 && answer?.query === q ? answer.hits : null;
  const state: 'idle' | 'loading' | 'done' | 'unavailable' =
    q.length < 2 ? 'idle' : answer?.query !== q ? 'loading' : answer.hits ? 'done' : 'unavailable';

  useEffect(() => {
    if (q.length < 2) return;
    let cancelled = false;
    void (async () => {
      const pagefind = await loadPagefind();
      if (cancelled) return;
      if (!pagefind) {
        setAnswer({ query: q, hits: null });
        return;
      }
      const search = await pagefind.debouncedSearch(q, {}, 200);
      if (cancelled || search === null) return;
      const data = await Promise.all(search.results.slice(0, 8).map((r) => r.data()));
      if (cancelled) return;
      setAnswer({
        query: q,
        hits: data.map((d) => ({
          url: cleanUrl(d.url),
          title: d.meta.title ?? d.url,
          excerpt: d.excerpt,
          sections: (d.sub_results ?? [])
            .filter((s) => s.url !== d.url && s.title !== d.meta.title)
            .slice(0, 3)
            .map((s) => ({ ...s, title: s.title.replace(/\s*#$/, ''), url: cleanUrl(s.url) })),
        })),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [q]);

  /** Arrow keys move between the input and the result links. */
  const onListKey = (event: ReactKeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const root = dialog.current;
    if (!root) return;
    const items = [
      input.current,
      ...root.querySelectorAll<HTMLElement>('[data-search-hit]'),
    ].filter((el): el is HTMLElement => !!el);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'ArrowDown' ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, 0);
    items[next]?.focus();
    event.preventDefault();
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-base text-muted hover:text-text"
        aria-keyshortcuts="/ Control+K"
        title={labels.shortcut}
        data-testid="search-button"
      >
        <svg
          viewBox="0 0 20 20"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="9" cy="9" r="5.5" />
          <path d="m13.5 13.5 3.5 3.5" />
        </svg>
        <span className="max-sm:sr-only">{labels.button}</span>
        <kbd
          aria-hidden="true"
          className="hidden rounded border border-border px-1.5 text-xs text-muted md:inline"
        >
          /
        </kbd>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="search-dialog m-0 mx-auto mt-[8vh] w-[calc(100%-2rem)] max-w-2xl rounded-xl border border-border bg-surface p-0 text-text shadow-xl"
        onClose={() => setQuery('')}
        onKeyDown={(event) => {
          // Escape closes at once (in a search field the browser would first only clear the text)
          if (event.key === 'Escape') {
            event.preventDefault();
            dialog.current?.close();
          }
        }}
        onClick={(event) => {
          // a click on the backdrop closes the dialog
          if (event.target === dialog.current) dialog.current?.close();
        }}
        data-testid="search-dialog"
      >
        <div className="flex items-center gap-2 border-b border-border p-3" onKeyDown={onListKey}>
          <h2 id={titleId} className="sr-only">
            {labels.dialogTitle}
          </h2>
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={labels.placeholder}
            aria-label={labels.dialogTitle}
            aria-controls={listId}
            autoComplete="off"
            spellCheck={false}
            className="h-11 min-w-0 flex-1 rounded-lg border border-border-strong bg-bg px-3 text-md text-text placeholder:text-muted"
            data-testid="search-input"
          />
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="h-11 rounded-lg px-3 text-base text-muted hover:bg-sunken hover:text-text"
          >
            {labels.close}
          </button>
        </div>
        <div
          id={listId}
          className="max-h-[60vh] overflow-y-auto p-3"
          aria-live="polite"
          onKeyDown={onListKey}
          data-testid="search-results"
        >
          {state === 'idle' ? <p className="px-2 py-1 text-sm text-muted">{labels.hint}</p> : null}
          {state === 'loading' && hits === null ? (
            <p className="px-2 py-1 text-sm text-muted">{labels.loading}</p>
          ) : null}
          {state === 'unavailable' ? (
            <p className="px-2 py-1 text-sm text-muted">{labels.unavailable}</p>
          ) : null}
          {state !== 'unavailable' && hits !== null && hits.length === 0 ? (
            <p className="px-2 py-1 text-sm text-muted">
              {labels.empty.replace('{query}', query.trim())}
            </p>
          ) : null}
          {hits !== null && hits.length > 0 ? (
            <>
              <h3 className="sr-only">{labels.results}</h3>
              <ul className="flex flex-col gap-1">
                {hits.map((hit) => (
                  <li key={hit.url}>
                    <a
                      href={hit.url}
                      data-search-hit
                      className="block rounded-lg px-3 py-2 hover:bg-sunken focus-visible:bg-sunken"
                    >
                      <span className="block font-medium text-primary-text">{hit.title}</span>
                      <span
                        className="search-excerpt mt-0.5 block text-sm text-muted"
                        dangerouslySetInnerHTML={{ __html: hit.excerpt }}
                      />
                    </a>
                    {hit.sections.length > 0 ? (
                      <ul className="ms-4 border-s border-border ps-2">
                        {hit.sections.map((section) => (
                          <li key={section.url}>
                            <a
                              href={section.url}
                              data-search-hit
                              className="block rounded-md px-2 py-1 text-sm hover:bg-sunken focus-visible:bg-sunken"
                            >
                              {section.title}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
