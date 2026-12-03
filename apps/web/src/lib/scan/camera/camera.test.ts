import { describe, expect, it, vi } from 'vitest';
import { fakeCamera, fakeStream } from '@/test/camera';
import {
  cameraBlocker,
  cameraProblemOf,
  hasTorch,
  listCameras,
  openCamera,
  stopStream,
} from './camera';
import { CAMERA_FORMATS, createDecoder, type DetectorClass } from './decoder';
import { REPEAT_WINDOW_MS, ScanGate } from './gate';
import { KEEP, median, ScanTimings } from './timings';

function nativeDetector(formats: string[], seen: string[] = []) {
  const constructed: Array<{ formats?: string[] }> = [];
  class Native {
    static getSupportedFormats = vi.fn(async () => formats);
    constructor(options?: { formats?: string[] }) {
      constructed.push(options ?? {});
    }
    async detect() {
      return seen.map((rawValue) => ({ rawValue }));
    }
  }
  return { Native: Native as unknown as DetectorClass, constructed };
}

function fallbackDetector() {
  const constructed: Array<{ formats?: string[] }> = [];
  class Fallback {
    constructor(options?: { formats?: string[] }) {
      constructed.push(options ?? {});
    }
    async detect() {
      return [{ rawValue: 'FROM-ZXING' }, { rawValue: '' }];
    }
  }
  return { loadFallback: vi.fn(async () => Fallback as unknown as DetectorClass), constructed };
}

describe('decoder selection', () => {
  it('uses the browser detector when it reads QR, Code128 and DataMatrix, and never loads the fallback', async () => {
    const { Native, constructed } = nativeDetector(
      ['qr_code', 'code_128', 'data_matrix', 'ean_13', 'aztec'],
      ['AT-0001'],
    );
    const fallback = fallbackDetector();
    const decoder = await createDecoder({ native: Native, loadFallback: fallback.loadFallback });
    expect(decoder.kind).toBe('native');
    expect(fallback.loadFallback).not.toHaveBeenCalled();
    // only our formats, and only those the browser has
    expect(constructed[0]!.formats).toEqual(['qr_code', 'code_128', 'data_matrix', 'ean_13']);
    expect(await decoder.detect({} as ImageBitmapSource)).toEqual(['AT-0001']);
  });

  it('falls back to ZXing when the browser has no BarcodeDetector (iOS Safari, Firefox)', async () => {
    const fallback = fallbackDetector();
    const decoder = await createDecoder({ loadFallback: fallback.loadFallback });
    expect(decoder.kind).toBe('zxing');
    expect(fallback.loadFallback).toHaveBeenCalledTimes(1);
    expect(fallback.constructed[0]!.formats).toEqual([...CAMERA_FORMATS]);
    // empty texts are dropped
    expect(await decoder.detect({} as ImageBitmapSource)).toEqual(['FROM-ZXING']);
  });

  it('falls back when the browser detector lacks one of our label formats (no DataMatrix)', async () => {
    const { Native } = nativeDetector(['qr_code', 'code_128']);
    const fallback = fallbackDetector();
    const decoder = await createDecoder({ native: Native, loadFallback: fallback.loadFallback });
    expect(decoder.kind).toBe('zxing');
  });

  it('falls back when the browser detector cannot list its formats', async () => {
    const { Native } = nativeDetector([]);
    (Native.getSupportedFormats as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('no'));
    const fallback = fallbackDetector();
    expect(
      (await createDecoder({ native: Native, loadFallback: fallback.loadFallback })).kind,
    ).toBe('zxing');
  });

  it('reads the same symbologies as the phone app', () => {
    expect(CAMERA_FORMATS).toEqual(['qr_code', 'code_128', 'data_matrix', 'code_39', 'ean_13']);
  });
});

describe('camera access', () => {
  it('an http page that is not localhost cannot have the camera (insecure), checked first', () => {
    expect(cameraBlocker({ isSecureContext: false })).toBe('insecure');
    expect(
      cameraBlocker({ isSecureContext: false, mediaDevices: fakeCamera().env.mediaDevices }),
    ).toBe('insecure');
  });

  it('a secure page without a camera API is unsupported; with one nothing blocks', () => {
    expect(cameraBlocker({ isSecureContext: true })).toBe('unsupported');
    expect(cameraBlocker(fakeCamera().env)).toBeNull();
  });

  it('maps getUserMedia errors to plain problems', () => {
    const named = (name: string) => cameraProblemOf(Object.assign(new Error(name), { name }));
    expect(named('NotAllowedError')).toBe('denied');
    expect(named('SecurityError')).toBe('insecure');
    expect(named('NotFoundError')).toBe('no-camera');
    expect(named('OverconstrainedError')).toBe('no-camera');
    expect(named('NotReadableError')).toBe('busy');
    expect(named('TypeError')).toBe('failed');
    expect(cameraProblemOf(null)).toBe('failed');
  });

  it('asks for the back camera, or exactly the chosen one, and no microphone', async () => {
    const { env, getUserMedia } = fakeCamera();
    await openCamera(null, env);
    await openCamera('cam-2', env);
    expect(getUserMedia).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        audio: false,
        video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
      }),
    );
    expect(getUserMedia).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        video: expect.objectContaining({ deviceId: { exact: 'cam-2' } }),
      }),
    );
  });

  it('stopStream stops every track and tolerates null', () => {
    const { stream, track } = fakeStream();
    stopStream(stream);
    stopStream(stream);
    stopStream(null);
    expect(track.stop).toHaveBeenCalledTimes(2);
    expect(track.readyState).toBe('ended');
  });

  it('lists video inputs only, and knows when there is a torch', async () => {
    const { env } = fakeCamera({
      devices: [
        { deviceId: 'a', label: 'Front' },
        { deviceId: 'b', label: 'Back' },
      ],
    });
    expect(await listCameras(env)).toEqual([
      { deviceId: 'a', label: 'Front' },
      { deviceId: 'b', label: 'Back' },
    ]);
    expect(hasTorch(fakeStream({ torch: true }).stream)).toBe(true);
    expect(hasTorch(fakeStream().stream)).toBe(false);
    expect(hasTorch(null)).toBe(false);
  });
});

describe('ScanGate (duplicate suppression)', () => {
  it('ignores the same code while it stays in view, and reads it again after the window', () => {
    const gate = new ScanGate();
    expect(gate.accept('A', 0)).toBe(true);
    expect(gate.accept('B', 10)).toBe(false); // busy: the first is still being handled
    gate.release(100);
    expect(gate.accept('A', 500)).toBe(false); // same label still in view
    expect(gate.accept('A', 500 + REPEAT_WINDOW_MS - 1)).toBe(false); // the window moved with it
    expect(gate.accept('B', 600)).toBe(true); // another label at once
    gate.release(700);
    expect(gate.accept('A', 4000)).toBe(true); // the first label again, later
  });
});

describe('ScanTimings (memory only)', () => {
  it('keeps the newest 20 and tells listeners', () => {
    const log = vi.fn();
    const store = new ScanTimings(log);
    const listener = vi.fn();
    store.subscribe(listener);
    for (let i = 0; i < KEEP + 5; i += 1)
      store.record({ ms: i, decodeMs: 1.4, decoder: 'zxing', outcome: 'ok' });
    expect(store.list()).toHaveLength(KEEP);
    expect(store.list()[0]!.ms).toBe(KEEP + 4);
    expect(store.list()[0]!.decodeMs).toBe(1);
    expect(listener).toHaveBeenCalledTimes(KEEP + 5);
    expect(log).toHaveBeenLastCalledWith('[scan] camera (zxing) -> ok in 24 ms, decode 1 ms');
    store.clear();
    expect(store.list()).toHaveLength(0);
  });

  it('median of odd and even lists', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(3);
  });
});
