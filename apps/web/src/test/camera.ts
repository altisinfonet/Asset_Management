import { vi } from 'vitest';
import type { CameraEnvironment } from '@/lib/scan/camera/camera';
import type { Decoder } from '@/lib/scan/camera/decoder';

/**
 * A fake camera and decoder for unit tests of camera scanning (M3-WEB-01). jsdom has no camera, no
 * video frames and no `BarcodeDetector`; these stand-ins let a test say what the camera "sees".
 */

export interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
  applyConstraints: ReturnType<typeof vi.fn>;
  getCapabilities: () => Record<string, unknown>;
  readyState: 'live' | 'ended';
}

export function fakeStream(options: { torch?: boolean } = {}) {
  const track: FakeTrack = {
    readyState: 'live',
    stop: vi.fn(() => {
      track.readyState = 'ended';
    }),
    applyConstraints: vi.fn(async () => undefined),
    getCapabilities: () => (options.torch ? { torch: true } : {}),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

export function fakeCamera(
  options: {
    secure?: boolean;
    fail?: string;
    torch?: boolean;
    devices?: Array<{ deviceId: string; label: string }>;
  } = {},
) {
  const tracks: FakeTrack[] = [];
  const getUserMedia = vi.fn(async () => {
    if (options.fail) throw Object.assign(new Error(options.fail), { name: options.fail });
    const { stream, track } = fakeStream({ torch: options.torch });
    tracks.push(track);
    return stream;
  });
  const enumerateDevices = vi.fn(async () =>
    (options.devices ?? [{ deviceId: 'cam-1', label: 'Back camera' }]).map((device) => ({
      ...device,
      kind: 'videoinput',
      groupId: 'g',
      toJSON: () => device,
    })),
  );
  const env: CameraEnvironment = {
    isSecureContext: options.secure ?? true,
    mediaDevices: {
      getUserMedia,
      enumerateDevices,
    } as unknown as CameraEnvironment['mediaDevices'],
  };
  return { env, getUserMedia, tracks };
}

/** A decoder that reports whatever `sees` holds (an empty string: nothing in view). */
export function fakeDecoder(kind: Decoder['kind'] = 'native') {
  const state = { sees: '' };
  const detect = vi.fn(async () => (state.sees ? [state.sees] : []));
  const decoder: Decoder = { kind, detect };
  return { decoder, state, detect, factory: vi.fn(async () => decoder) };
}

/**
 * jsdom's `<video>` never has a frame and `play()` is not implemented: make every video "ready" for
 * the length of a test. Returns the undo.
 */
export function readyVideo(): () => void {
  const proto = HTMLMediaElement.prototype;
  const ready = vi.spyOn(proto, 'readyState', 'get').mockReturnValue(4);
  const play = vi.spyOn(proto, 'play').mockImplementation(async () => undefined);
  const pause = vi.spyOn(proto, 'pause').mockImplementation(() => undefined);
  return () => {
    ready.mockRestore();
    play.mockRestore();
    pause.mockRestore();
  };
}

/**
 * The browser as a whole (for screens that do not take a fake camera through props): a secure page,
 * `navigator.mediaDevices` and a native `BarcodeDetector` reading `state.sees`. Returns the undo.
 */
export function installBrowserCamera() {
  const camera = fakeCamera();
  const state = { sees: '' };
  class FakeBarcodeDetector {
    static getSupportedFormats = async () => [
      'qr_code',
      'code_128',
      'data_matrix',
      'code_39',
      'ean_13',
    ];
    async detect() {
      return state.sees ? [{ rawValue: state.sees, format: 'qr_code' }] : [];
    }
  }
  const win = window as unknown as Record<string, unknown>;
  const secure = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  const media = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: camera.env.mediaDevices,
  });
  win.BarcodeDetector = FakeBarcodeDetector;
  const undoVideo = readyVideo();
  return {
    state,
    camera,
    restore() {
      undoVideo();
      delete win.BarcodeDetector;
      if (secure) Object.defineProperty(window, 'isSecureContext', secure);
      else delete win.isSecureContext;
      if (media) Object.defineProperty(navigator, 'mediaDevices', media);
      else delete (navigator as unknown as Record<string, unknown>).mediaDevices;
    },
  };
}
