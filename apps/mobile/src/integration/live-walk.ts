/**
 * Shared by the checklist walks of the real app (live-checklist-*.test.tsx, the `live-screens` project):
 * the app started as Expo Go starts it, typing, tabs, the camera stand-in, a picture "chosen from the
 * gallery" that really reaches the storage, the hand-off to a browser check, and the browser-side
 * setup an administrator does in the web app (made here with the app's own API client).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { PASSWORD } from './live-helpers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let current: { unmount(): Promise<void> } | null = null;

/** The app as Expo Go starts it (or as it starts again after being swiped away): src/app from `/`. */
export async function openApp(): Promise<void> {
  await current?.unmount();
  current = await renderRouter('./src/app', { initialUrl: '/' });
  // renderRouter switches to fake timers; a phone has real ones (the server check's timeout, waits).
  jest.useRealTimers();
}

export async function closeApp(): Promise<void> {
  await current?.unmount();
  current = null;
}

/** Types like a person: what is typed must be in the field (a screen that just opened may still settle). */
export async function type(testId: string, text: string): Promise<void> {
  await waitFor(
    async () => {
      await fireEvent.changeText(screen.getByTestId(testId), text);
      expect(screen.getByTestId(testId).props.value).toBe(text);
    },
    { timeout: 8000 },
  );
}

/** Taps what has this test id once it is on screen. */
export async function tap(testId: string, timeout = 8000): Promise<void> {
  await fireEvent.press(await screen.findByTestId(testId, {}, { timeout }));
}

/** The connect screen and the sign-in screen, as on a phone that was never set up. */
export async function connectAndSignIn(server: string, email: string, password = PASSWORD) {
  await screen.findByTestId('connect-screen', {}, { timeout: 8000 });
  await type('server-url', server);
  await fireEvent.press(screen.getByTestId('connect'));
  await signInHere(email, password);
}

export async function signInHere(email: string, password = PASSWORD) {
  await screen.findByTestId('sign-in-screen', {}, { timeout: 10_000 });
  await type('email', email);
  await type('password', password);
  await fireEvent.press(screen.getByTestId('sign-in'));
  await screen.findByTestId('home-screen', {}, { timeout: 10_000 });
}

/** Me, Sign out: back on Sign in. */
export async function signOutHere() {
  await tab('Me');
  await tap('sign-out');
  await screen.findByTestId('sign-in-screen', {}, { timeout: 8000 });
}

export async function tab(name: 'Home' | 'Assets' | 'Scan' | 'Loaners' | 'Me'): Promise<void> {
  await fireEvent.press(screen.getByLabelText(name));
}

// The camera of Expo Go (jest.setup.js stand-in): "show" a code to the scanner on screen.
const camera = (
  jest.requireMock('expo-camera') as { __camera: { scan: (data: string) => boolean } }
).__camera;

/** Shows a code to the camera on screen (waits until a camera is reading, as a person waits). */
export async function showToCamera(data: string): Promise<void> {
  await waitFor(() => expect(camera.scan(data)).toBe(true), { timeout: 8000 });
}

/** A label's QR code as printed by the web (any host: the app reads the code after `/s/`). */
export const qr = (labelCode: string) => `http://192.168.1.101:3001/s/${labelCode}`;

/** Waits until `fn` passes (a screen updating from the server). */
export async function until(fn: () => void, timeout = 10_000): Promise<void> {
  await waitFor(fn, { timeout });
}

// ------------------------------------------------------------------------------- pictures

/**
 * A real 8 x 8 JPEG padded to exactly 300 bytes (the size the jest stand-in of expo-image-manipulator
 * gives every downscaled picture), so the size the app declares and the bytes sent agree.
 */
const JPEG_300 =
  '/9j//gAdICAgICAgICAgICAgICAgICAgICAgICAgICAg/9sAQwAQCwwODAoQDg0OEhEQExgoGhgWFhgxIyUdKDozPTw5Mzg3QEhcTkBEV0U3OFBtUVdfYmdoZz5NcXlwZHhcZWdj/9sAQwEREhIYFRgvGhovY0I4QmNjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj/8AAEQgACAAIAwEiAAIRAQMRAf/EABUAAQEAAAAAAAAAAAAAAAAAAAAB/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABUBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AoBCaf//Z';

/**
 * The phone's native upload (expo-file-system `File.upload`) made for real: the presigned PUT with the
 * API's headers and a real JPEG, so the storage holds the picture and the virus check passes it.
 * Returns the uploads made.
 */
export function realUploads(nodeFetch: typeof fetch): Array<{ url: string; status: number }> {
  const made: Array<{ url: string; status: number }> = [];
  const fs = jest.requireMock('expo-file-system') as {
    File: { prototype: { upload: unknown } };
  };
  fs.File.prototype.upload = async function upload(
    url: string,
    options: {
      httpMethod?: string;
      headers?: Record<string, string>;
      onProgress?: (p: { bytesSent: number; totalBytes: number }) => void;
    },
  ) {
    const body = Buffer.from(JPEG_300, 'base64');
    const res = await nodeFetch(url, {
      method: options?.httpMethod ?? 'PUT',
      headers: options?.headers ?? {},
      body,
    });
    await res.arrayBuffer();
    options?.onProgress?.({ bytesSent: body.length, totalBytes: body.length });
    made.push({ url, status: res.status });
    return { status: res.status, body: '', headers: {} };
  };
  return made;
}

/** The next "Choose from gallery" picks a picture (expo-image-picker stand-in). */
export function galleryHasPicture(): void {
  const picker = jest.requireMock('expo-image-picker') as {
    __picker: { result: unknown };
  };
  picker.__picker.result = {
    canceled: false,
    assets: [{ uri: `file:///gallery/IMG_${Date.now()}.jpg`, width: 1600, height: 1200 }],
  };
}

// ------------------------------------------------------------------------------- the browser

const HANDOFF = process.env.CHECKLIST_HANDOFF_DIR;

/**
 * Hands a step to the browser run (Playwright, the web's production export): writes `<step>.json`
 * and waits for the browser's `<step>.done` (its findings). Without CHECKLIST_HANDOFF_DIR nothing
 * waits (the step's web side is then read through the API only).
 */
export async function handoff(step: string, data: unknown, timeoutMs = 600_000): Promise<unknown> {
  if (!HANDOFF) return null;
  mkdirSync(HANDOFF, { recursive: true });
  writeFileSync(join(HANDOFF, `${step}.json`), JSON.stringify(data, null, 2));
  const done = join(HANDOFF, `${step}.done`);
  const until = Date.now() + timeoutMs;
  while (!existsSync(done)) {
    if (Date.now() > until) throw new Error(`the browser did not answer step ${step}`);
    await sleep(500);
  }
  const text = readFileSync(done, 'utf8');
  const answer = JSON.parse(text || 'null') as { ok?: boolean; error?: string } | null;
  if (answer && answer.ok === false) throw new Error(`browser, step ${step}: ${answer.error}`);
  return answer;
}

/** Writes what the walk saw (for the run report) to CHECKLIST_NOTES_DIR (or the hand-off folder). */
export function note(step: string, data: unknown): void {
  const dir = process.env.CHECKLIST_NOTES_DIR ?? HANDOFF;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${step}.seen.json`), JSON.stringify(data, null, 2));
}

export { sleep };
