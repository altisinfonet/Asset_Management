import {
  createMobileReporter,
  installGlobalErrorHandler,
  type GlobalErrorUtils,
} from './error-reporting';

// A made-up DSN built at run time (gitleaks runs over the history).
const DSN = `https://${'ef56'.repeat(8)}@errors.example.test/9`;

function fakeErrorUtils() {
  const previous = jest.fn();
  let handler: (error: unknown, isFatal?: boolean) => void = previous;
  const utils: GlobalErrorUtils = {
    getGlobalHandler: () => handler,
    setGlobalHandler: (h) => {
      handler = h;
    },
  };
  return { utils, previous, fire: (e: unknown, fatal?: boolean) => handler(e, fatal) };
}

function recordingReporter() {
  const bodies: string[] = [];
  const reporter = createMobileReporter(DSN, {
    fetch: (_url, init) => {
      bodies.push(init.body);
      return Promise.resolve({ ok: true });
    },
  });
  const events = () =>
    bodies.map(
      (b) => JSON.parse(b.split('\n')[2]!) as { level: string; tags: Record<string, string> },
    );
  return { reporter, bodies, events };
}

describe('mobile error reporting', () => {
  it('is off without EXPO_PUBLIC_SENTRY_DSN and leaves the handler alone', () => {
    const { utils, previous, fire } = fakeErrorUtils();
    expect(installGlobalErrorHandler(createMobileReporter(undefined), utils)).toBe(false);
    fire(new Error('x'));
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it('reports an error, then calls the previous handler', async () => {
    const { utils, previous, fire } = fakeErrorUtils();
    const { reporter, events, bodies } = recordingReporter();
    expect(installGlobalErrorHandler(reporter, utils)).toBe(true);
    const err = new Error('scan failed for pat@example.com');
    fire(err, false);
    expect(previous).toHaveBeenCalledWith(err, false);
    await reporter.flush();
    expect(events()[0]).toMatchObject({
      level: 'error',
      tags: { app: 'mobile', source: 'global', fatal: 'false' },
    });
    expect(bodies.join('')).not.toContain('pat@example.com');
  });

  it('holds a fatal error until its event is sent, then calls the previous handler', async () => {
    const { utils, previous, fire } = fakeErrorUtils();
    const { reporter, events } = recordingReporter();
    installGlobalErrorHandler(reporter, utils);
    fire(new TypeError('fatal'), true);
    await reporter.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(events()[0]!.level).toBe('fatal');
    expect(previous).toHaveBeenCalledTimes(1);
  });
});
