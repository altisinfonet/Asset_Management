/**
 * Shared by the 0.3.4 screen tests: a routed fake API under the app's real typed client, the real
 * retry queue over memory (sending through `sendAction`, as `OutboxProvider` does), and the render
 * wrapper with safe-area metrics.
 */
import { createTypedClient, type TypedClient } from '@assettracker/api-client';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { sendAction } from '@/lib/actions';
import { type FileUploader, uploadPhoto } from '@/lib/custody-api';
import { Outbox } from '@/lib/outbox';
import type { OutboxValue } from '@/lib/outbox-context';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

export const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

export type Route = (call: Call) => Response | Promise<Response> | undefined | null;

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  });
}

/** A fake API: `route` answers what it knows; anything else is `404 not-found`. */
export function routedApi(route: Route) {
  const calls: Call[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const request = input as Request;
    const url = new URL(request.url);
    const text = await request.text();
    const call: Call = {
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      headers: request.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined,
    };
    calls.push(call);
    return (await route(call)) ?? json(404, { code: 'not-found', detail: 'Not found.' });
  }) as typeof fetch;
  const api = createTypedClient({ baseUrl: 'http://192.168.1.101:3000', fetch: fetchFn });
  return { api, calls, posts: () => calls.filter((c) => c.method !== 'GET') };
}

export const okUploader: FileUploader = jest.fn(async (_r, onProgress) => {
  onProgress?.(1);
  return { status: 200 };
});

/** The real retry queue over memory, sending through the app's calls (like OutboxProvider). */
export async function queueFor(api: TypedClient, uploader: FileUploader = okUploader) {
  let text: string | null = null;
  const box = await Outbox.open({
    storage: {
      read: async () => text,
      write: async (t) => {
        text = t;
      },
      clear: async () => {
        text = null;
      },
    },
    owner: 'x s',
    send: (e) => sendAction(api, e),
    upload: async (e, p, onProgress) => ({
      id: (await uploadPhoto(api, uploader, e.assetId, p, onProgress)).id,
    }),
    removeFile: async () => undefined,
    removeAllFiles: async () => undefined,
    newKey: () => `k-${Math.random().toString(36).slice(2, 12)}`,
  });
  const value: OutboxValue = {
    get snapshot() {
      return box.snapshot();
    },
    ready: true,
    submit: (d) => box.submit(d),
    drain: async () => {
      await box.drain();
    },
    discard: (id) => box.discard(id),
    rememberPerson: (p) => box.rememberPerson(p),
    recentPeople: () => box.recentPeople(),
    ownsFile: (uri) => box.ownsFile(uri),
    onSettled: (listener) => box.onSettled(listener),
  };
  return { box, value, stored: () => (text ? (JSON.parse(text) as { entries: unknown[] }) : null) };
}
