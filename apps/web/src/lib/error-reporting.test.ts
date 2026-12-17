import { afterEach, describe, expect, it } from 'vitest';
import {
  createWebReporter,
  installGlobalErrorHandlers,
  reportError,
  setWebReporterForTests,
} from './error-reporting';

// A made-up DSN built at run time (gitleaks runs over the history).
const DSN = `https://${'cd34'.repeat(8)}@errors.example.test/5`;

function recording() {
  const bodies: string[] = [];
  const reporter = createWebReporter(DSN, {
    fetch: (_url, init) => {
      bodies.push(init.body);
      return Promise.resolve({ ok: true });
    },
  });
  setWebReporterForTests(reporter);
  return {
    reporter,
    events: async () => {
      await reporter.flush();
      return bodies.map((b) => JSON.parse(b.split('\n')[2]!) as { tags: Record<string, string> });
    },
    bodies,
  };
}

afterEach(() => {
  setWebReporterForTests(createWebReporter(undefined));
  window.history.replaceState(null, '', '/');
});

describe('web error reporting', () => {
  it('is off without NEXT_PUBLIC_SENTRY_DSN', () => {
    const reporter = createWebReporter(undefined);
    expect(reporter.enabled).toBe(false);
    setWebReporterForTests(reporter);
    expect(() => reportError(new Error('x'), 'test')).not.toThrow();
    expect(installGlobalErrorHandlers()()).toBeUndefined();
  });

  it('sends the path of the page, never its query, fragment or an email', async () => {
    const { events, bodies } = recording();
    window.history.replaceState(null, '', '/assets/123/?search=pat@example.com#tab');
    reportError(new Error('render failed for pat@example.com'), 'error-boundary');
    const [event] = await events();
    expect(event!.tags).toMatchObject({
      app: 'web',
      source: 'error-boundary',
      route: '/assets/123/',
    });
    expect(bodies.join('')).not.toContain('pat@example.com');
    expect(bodies.join('')).not.toContain('search=');
  });

  it('reports window errors and unhandled rejections once installed', async () => {
    const { events } = recording();
    const uninstall = installGlobalErrorHandlers();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'image failed' })); // no error object: ignored
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    rejection.reason = new TypeError('rejected');
    window.dispatchEvent(rejection);
    uninstall();
    const sources = (await events()).map((e) => e.tags.source);
    expect(sources).toEqual(['window.error', 'unhandledrejection']);
  });
});
