/**
 * Which barcode decoder the camera uses (M3-WEB-01, ED-57): the browser's own `BarcodeDetector` where
 * it reads our labels (Chrome and Edge on Android, ChromeOS and macOS), otherwise the ZXing
 * WebAssembly decoder of the `barcode-detector` ponyfill (iOS Safari, Firefox, Chrome on Windows and
 * Linux). The fallback is loaded only when a camera is opened on such a browser, so no page pays for
 * it up front, and its `.wasm` file is served by us (never the package's default CDN).
 */

/**
 * The symbologies the camera looks for, the same as the phone app (apps/mobile `BARCODE_TYPES`): the
 * label's QR and Code128 (M2-TAG), DataMatrix for small labels, Code39 and EAN-13 for manufacturer
 * and older asset stickers. Names as in the Barcode Detection API.
 */
export const CAMERA_FORMATS = ['qr_code', 'code_128', 'data_matrix', 'code_39', 'ean_13'] as const;
export type CameraFormat = (typeof CAMERA_FORMATS)[number];

/** The formats the browser's own detector must read for us to prefer it over the fallback. */
const REQUIRED_NATIVE: readonly CameraFormat[] = ['qr_code', 'code_128', 'data_matrix'];

export type DecoderKind = 'native' | 'zxing';

/** The part of a `BarcodeDetector` we use (the browser's or the ponyfill's). */
export interface DetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string; format?: string }>>;
}
export interface DetectorClass {
  new (options?: { formats?: string[] }): DetectorLike;
  getSupportedFormats?: () => Promise<readonly string[]>;
}

export interface Decoder {
  kind: DecoderKind;
  /** The texts of the codes in the frame (empty when none). */
  detect(source: ImageBitmapSource): Promise<string[]>;
}

export interface DecoderEnvironment {
  /** `window.BarcodeDetector` when the browser has one. */
  native?: DetectorClass;
  /** Loads the ZXing fallback (a dynamic import, see `loadZxingDetector`). */
  loadFallback: () => Promise<DetectorClass>;
}

function wrap(kind: DecoderKind, detector: DetectorLike): Decoder {
  return {
    kind,
    async detect(source) {
      const found = await detector.detect(source);
      return found.map((code) => code.rawValue).filter((text) => text.length > 0);
    },
  };
}

/**
 * The browser's detector when it reads QR, Code128 and DataMatrix; otherwise the fallback. A native
 * detector that cannot list its formats, or throws while doing so, is not trusted.
 */
export async function createDecoder(
  env: DecoderEnvironment = browserEnvironment(),
): Promise<Decoder> {
  const Native = env.native;
  if (Native && typeof Native.getSupportedFormats === 'function') {
    try {
      const supported = await Native.getSupportedFormats();
      if (REQUIRED_NATIVE.every((format) => supported.includes(format))) {
        const formats = CAMERA_FORMATS.filter((format) => supported.includes(format));
        return wrap('native', new Native({ formats }));
      }
    } catch {
      // fall through to the fallback
    }
  }
  const Fallback = await env.loadFallback();
  return wrap('zxing', new Fallback({ formats: [...CAMERA_FORMATS] }));
}

export function browserEnvironment(): DecoderEnvironment {
  const native =
    typeof window !== 'undefined'
      ? (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector
      : undefined;
  return { native, loadFallback: loadZxingDetector };
}

let fallback: Promise<DetectorClass> | null = null;

/**
 * The ZXing ponyfill, imported on first use only (its own chunk), with the reader `.wasm` emitted by
 * the bundler into `_next/static/media/` (hashed, same origin) instead of the jsDelivr default.
 */
export function loadZxingDetector(): Promise<DetectorClass> {
  fallback ??= import('barcode-detector/ponyfill')
    .then((module) => {
      const wasmUrl = new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).href;
      module.prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) =>
            path.endsWith('.wasm') ? wasmUrl : prefix + path,
        },
      });
      return module.BarcodeDetector as unknown as DetectorClass;
    })
    .catch((err: unknown) => {
      // a failed chunk or file load may succeed on the next try
      fallback = null;
      throw err;
    });
  return fallback;
}
