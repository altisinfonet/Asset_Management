import { createHash } from 'node:crypto';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import type { ImageKind } from './model.js';

/** What the operator may upload. No SVG: it can carry scripts, and mail clients do not show it. */
export const IMAGE_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageUploadType = (typeof IMAGE_UPLOAD_TYPES)[number];

/** The upload travels as base64 in a JSON body, which the API limits to 1 MiB. */
export const IMAGE_UPLOAD_MAX_BYTES = 700 * 1024;
/** A small file can describe a huge picture (an "image bomb"): nothing above this is decoded. */
export const IMAGE_MAX_PIXELS = 16_000_000;

/** The logo fits a box twice its largest size on screen; the favicon is a square. */
const LOGO_BOX = { width: 480, height: 160 };
const FAVICON_SIZE = 96;
/** What an iPhone takes for its home screen. */
const TOUCH_ICON_SIZE = 180;
const MIN_SIDE = 16;

export interface PreparedImage {
  id: string;
  contentType: 'image/png';
  width: number;
  height: number;
  bytes: Uint8Array<ArrayBuffer>;
}

export class ImageRefused extends Error {
  constructor(
    readonly code: 'type-mismatch' | 'unsupported-type' | 'too-large' | 'too-small' | 'unreadable',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Checks an uploaded logo or favicon and encodes it again as a PNG of our own (ED-101): the type is read from the
 * bytes and must be the one declared, a picture of too many pixels is refused before it is decoded, and only the
 * decoded pixels are kept (no metadata, nothing hidden behind the picture). An animation becomes its first frame.
 * `touch_icon` is the version of a favicon for a phone's home screen: on white, because a phone shows transparent
 * pixels as black.
 */
export async function prepareImage(
  kind: ImageKind | 'touch_icon',
  input: Uint8Array,
  declared: ImageUploadType,
): Promise<PreparedImage> {
  if (input.byteLength > IMAGE_UPLOAD_MAX_BYTES) {
    throw new ImageRefused('too-large', 'The picture is larger than 700 KB.');
  }
  const found = (await fileTypeFromBuffer(input).catch(() => undefined))?.mime;
  if (!found || !(IMAGE_UPLOAD_TYPES as readonly string[]).includes(found)) {
    throw new ImageRefused('unsupported-type', 'Choose a PNG, JPEG or WebP picture.');
  }
  if (found !== declared) {
    throw new ImageRefused(
      'type-mismatch',
      `The file says it is ${declared} but its content is ${found}.`,
    );
  }
  const options = { limitInputPixels: IMAGE_MAX_PIXELS, failOn: 'error' as const };
  let pixels: { width: number; height: number };
  try {
    const meta = await sharp(input, options).metadata();
    pixels = { width: meta.width, height: meta.height };
  } catch (err) {
    throw refusalOf(err);
  }
  if (pixels.width * pixels.height > IMAGE_MAX_PIXELS) throw tooManyPixels();
  if (pixels.width < MIN_SIDE || pixels.height < MIN_SIDE) {
    throw new ImageRefused('too-small', `The picture is smaller than ${MIN_SIDE} by ${MIN_SIDE}.`);
  }
  try {
    const turned = sharp(input, options).rotate();
    const sized =
      kind === 'logo'
        ? turned.resize({ ...LOGO_BOX, fit: 'inside', withoutEnlargement: true })
        : kind === 'favicon'
          ? turned.resize({
              width: FAVICON_SIZE,
              height: FAVICON_SIZE,
              fit: 'contain',
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            })
          : turned
              .flatten({ background: '#ffffff' })
              .resize(TOUCH_ICON_SIZE, TOUCH_ICON_SIZE, { fit: 'contain', background: '#ffffff' });
    const { data, info } = await sized
      .toColourspace('srgb')
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return {
      id: createHash('sha256').update(data).digest('hex'),
      contentType: 'image/png',
      width: info.width,
      height: info.height,
      bytes: new Uint8Array(data),
    };
  } catch (err) {
    throw refusalOf(err);
  }
}

const tooManyPixels = () =>
  new ImageRefused('too-large', 'The picture has too many pixels (at most 16 million).');

function refusalOf(err: unknown): ImageRefused {
  return /pixel limit/i.test(String(err))
    ? tooManyPixels()
    : new ImageRefused('unreadable', 'The picture could not be read. It may be damaged.');
}
