'use client';

import { tokens } from '@assettracker/ui-tokens';
import { useEffect, useRef, useState } from 'react';

interface RedocGlobal {
  init: (
    spec: unknown,
    options: Record<string, unknown>,
    element: HTMLElement,
    callback?: (error?: unknown) => void,
  ) => void;
}

declare global {
  interface Window {
    Redoc?: RedocGlobal;
  }
}

/** Where scripts/prepare-assets.mjs puts the renderer and the public contract. */
const REDOC_SCRIPT = '/api-reference/redoc.standalone.js';
const SPEC_URL = '/downloads/openapi.json';

type Scheme = 'light' | 'dark';

const fontSans = tokens.font.family.sans.join(', ');
const fontMono = tokens.font.family.mono.join(', ');

/**
 * Redoc's theme from the design tokens (packages/ui-tokens), one per colour scheme: Redoc computes shades from the
 * colours (polished), so it needs real colours, not CSS variables. The code panel on the right is dark in both
 * schemes, like the app's sidebar.
 */
export function redocTheme(scheme: Scheme) {
  const c = tokens.color[scheme];
  const light = tokens.color.light;
  return {
    spacing: { unit: 5, sectionHorizontal: 32, sectionVertical: 28 },
    breakpoints: { small: '50rem', medium: '80rem', large: '105rem' },
    colors: {
      tonalOffset: 0.15,
      // main: the one-of buttons (white text on it, or it on white) and the download button (restyled in globals.css)
      primary: { main: light.primary.solid, light: c.primary.text, dark: c.primary.text },
      success: { main: c.success.text },
      warning: { main: c.warning.text, dark: c.warning.text },
      error: { main: c.danger.text },
      text: { primary: c.text, secondary: c.muted },
      border: { dark: c['border-strong'], light: c.border },
      responses: {
        // the selected tab is light (Redoc), so its text is the light scheme's dark colour in both schemes
        success: {
          color: c.success.text,
          backgroundColor: c.success.subtle,
          tabTextColor: light.success.text,
        },
        error: {
          color: c.danger.text,
          backgroundColor: c.danger.subtle,
          tabTextColor: light.danger.text,
        },
        redirect: {
          color: c.warning.text,
          backgroundColor: c.warning.subtle,
          tabTextColor: light.warning.text,
        },
        info: { color: c.info.text, backgroundColor: c.info.subtle, tabTextColor: light.info.text },
      },
      // white text on the method badges: the light scheme's solid colours in both schemes
      http: {
        get: light.info.solid,
        post: light.success.solid,
        put: light.warning.solid,
        options: light.muted,
        patch: light.warning.solid,
        delete: light.danger.solid,
        basic: light.muted,
        link: light.primary.solid,
        head: light.muted,
      },
    },
    schema: {
      linesColor: c['border-strong'],
      typeNameColor: c.muted,
      typeTitleColor: c.text,
      requireLabelColor: c.danger.text,
      nestedBackground: c.sunken,
      arrow: { color: c.muted },
    },
    typography: {
      fontSize: '15px',
      lineHeight: '1.6em',
      fontFamily: fontSans,
      smoothing: 'antialiased',
      headings: { fontFamily: fontSans, fontWeight: '600', lineHeight: '1.3em' },
      code: {
        fontSize: '13px',
        fontFamily: fontMono,
        color: c.text,
        backgroundColor: c.sunken,
        wrap: true,
      },
      links: { color: c.primary.text, visited: c.primary.text, hover: c.primary.hover },
    },
    sidebar: {
      width: '280px',
      backgroundColor: c.surface,
      textColor: c.text,
      activeTextColor: c.primary.text,
      groupItems: { activeBackgroundColor: c.sunken, activeTextColor: c.primary.text },
      level1Items: { activeBackgroundColor: c.sunken, activeTextColor: c.primary.text },
      arrow: { color: c.muted },
    },
    rightPanel: {
      backgroundColor: tokens.color.dark.bg,
      textColor: tokens.color.dark.text,
      width: '40%',
    },
    codeBlock: { backgroundColor: tokens.color.dark.surface },
    fab: { backgroundColor: c.surface, color: c.primary.text },
  };
}

function currentScheme(): Scheme {
  const forced = document.documentElement.getAttribute('data-theme');
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function loadScript(): Promise<RedocGlobal> {
  if (window.Redoc) return Promise.resolve(window.Redoc);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = REDOC_SCRIPT;
    script.async = true;
    script.onload = () => (window.Redoc ? resolve(window.Redoc) : reject(new Error('no Redoc')));
    script.onerror = () => reject(new Error('Redoc did not load'));
    document.head.appendChild(script);
  });
}

/** The header's height: Redoc keeps its menu and the operation it scrolls to below it. */
function headerOffset(): number {
  return document.querySelector('[data-docs-header]')?.getBoundingClientRect().height ?? 64;
}

/**
 * The API reference: Redoc (redoc 2.5, MIT, the standalone bundle served from this site, no CDN) renders the public
 * contract (`/downloads/openapi.json`) in the brand's colours, and renders again in the other scheme when the visitor
 * or the system switches between light and dark. Every operation shows its curl sample (`x-codeSamples`) with a copy
 * button. There is no "Try it" panel: Redoc has none, and one would need the API to answer CORS to this site's
 * origin (ADR 0013).
 */
export function ApiReference({
  loadingText,
  failedText,
}: {
  loadingText: string;
  failedText: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    let cancelled = false;
    let spec: unknown = null;
    let shown: Scheme | null = null;
    let cleanup = () => {};

    const render = (redoc: RedocGlobal) => {
      const scheme = currentScheme();
      if (!host.current || scheme === shown) return;
      shown = scheme;
      // a fresh element for each render (Redoc mounts its own React root into it)
      const mount = document.createElement('div');
      host.current.replaceChildren(mount);
      redoc.init(
        spec,
        {
          scrollYOffset: headerOffset,
          theme: redocTheme(scheme),
          nativeScrollbars: true,
          pathInMiddlePanel: true,
          requiredPropsFirst: true,
          expandResponses: '200,201',
          jsonSampleExpandLevel: 2,
          hideSingleRequestSampleTab: true,
          menuToggle: true,
          downloadFileName: 'openapi.json',
          showObjectSchemaExamples: true,
          generatedPayloadSamplesMaxDepth: 4,
        },
        mount,
        (error) => {
          if (!cancelled) setState(error ? 'failed' : 'ready');
        },
      );
    };

    void (async () => {
      try {
        const [redoc, response] = await Promise.all([loadScript(), fetch(SPEC_URL)]);
        if (!response.ok) throw new Error(`${SPEC_URL}: ${response.status}`);
        spec = await response.json();
        if (cancelled) return;
        render(redoc);
        const again = () => {
          if (window.Redoc) render(window.Redoc);
        };
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        media.addEventListener('change', again);
        const observer = new MutationObserver(again);
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme'],
        });
        // a code sample that scrolls sideways must be reachable with the keyboard (WCAG 2.1.1): Redoc's <pre>
        // elements get tabindex="0" as they appear
        const focusable = () => {
          for (const pre of host.current?.querySelectorAll('pre:not([tabindex])') ?? [])
            pre.setAttribute('tabindex', '0');
        };
        const samples = new MutationObserver(focusable);
        if (host.current) samples.observe(host.current, { childList: true, subtree: true });
        focusable();
        cleanup = () => {
          media.removeEventListener('change', again);
          observer.disconnect();
          samples.disconnect();
        };
      } catch {
        if (!cancelled) setState('failed');
      }
    })();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, []);

  return (
    <div className="api-reference" data-testid="api-reference" data-state={state}>
      {state === 'loading' ? (
        <p className="mx-auto max-w-6xl px-4 py-10 text-base text-muted sm:px-6" role="status">
          {loadingText}
        </p>
      ) : null}
      {state === 'failed' ? (
        <p className="mx-auto max-w-6xl px-4 py-10 text-base text-danger-text sm:px-6" role="alert">
          {failedText}
        </p>
      ) : null}
      <div ref={host} />
    </div>
  );
}
