import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { IMAGE_UPLOAD_MAX_BYTES, prepareImage } from './images.js';

/** An uploaded logo or favicon (ED-101): what it really is, not what it says; nothing but the pixels is kept. */
const picture = (width: number, height: number, colour = '#205493') =>
  sharp({ create: { width, height, channels: 4, background: colour } });

/** A PNG whose header claims a size its few bytes do not hold. */
function bomb(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.alloc(1024))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('prepareImage', () => {
  it('fits a logo into its box and never enlarges a small one', async () => {
    const big = await prepareImage('logo', await picture(2000, 500).png().toBuffer(), 'image/png');
    expect(big).toMatchObject({ width: 480, height: 120, contentType: 'image/png' });
    const small = await prepareImage(
      'logo',
      await picture(100, 40).webp().toBuffer(),
      'image/webp',
    );
    expect(small).toMatchObject({ width: 100, height: 40 });
    expect((await sharp(small.bytes).metadata()).format).toBe('png');
  });

  it('makes a favicon a square with a transparent border', async () => {
    const icon = await prepareImage(
      'favicon',
      await picture(200, 100).png().toBuffer(),
      'image/png',
    );
    expect(icon).toMatchObject({ width: 96, height: 96 });
    const { data } = await sharp(icon.bytes).raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it('makes the home screen version of a favicon: larger, square and never transparent', async () => {
    const wide = sharp({
      create: {
        width: 400,
        height: 200,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 0.5 },
      },
    });
    const icon = await prepareImage('touch_icon', await wide.png().toBuffer(), 'image/png');
    expect(icon).toMatchObject({ width: 180, height: 180 });
    const { data, info } = await sharp(icon.bytes).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    const at = (x: number, y: number) => [
      ...data.subarray((y * 180 + x) * 3, (y * 180 + x) * 3 + 3),
    ];
    // white above the picture, and white behind its half transparent red: a phone would show both as black
    expect(at(0, 0)).toEqual([255, 255, 255]);
    const [red, green] = at(90, 90);
    expect(red).toBe(255);
    expect(green).toBeGreaterThan(100);
  });

  it('keeps no metadata and nothing after the picture', async () => {
    const marker = 'hidden-in-the-file';
    const jpeg = await picture(64, 64)
      .withExif({ IFD0: { Copyright: marker } })
      .jpeg()
      .toBuffer();
    expect(jpeg.includes(marker)).toBe(true);
    const out = await prepareImage(
      'logo',
      Buffer.concat([jpeg, Buffer.from(`<script>${marker}</script>`)]),
      'image/jpeg',
    );
    expect(Buffer.from(out.bytes).includes(marker)).toBe(false);
  });

  it('names the same picture the same', async () => {
    const png = await picture(64, 64).png().toBuffer();
    const [a, b] = [
      await prepareImage('logo', png, 'image/png'),
      await prepareImage('logo', png, 'image/png'),
    ];
    expect(a.id).toBe(b.id);
    expect(a.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['a type that is not the content', () => picture(64, 64).jpeg().toBuffer(), 'type-mismatch'],
    [
      'SVG',
      async () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      'unsupported-type',
    ],
    ['a GIF', () => picture(64, 64).gif().toBuffer(), 'unsupported-type'],
    ['HTML', async () => Buffer.from('<!doctype html><script>1</script>'), 'unsupported-type'],
    ['an image bomb', async () => bomb(50_000, 50_000), 'too-large'],
    ['more pixels than allowed', () => picture(5000, 4000).png().toBuffer(), 'too-large'],
    ['a tiny picture', () => picture(8, 8).png().toBuffer(), 'too-small'],
    ['a damaged picture', async () => bomb(200, 200), 'unreadable'],
    ['too many bytes', async () => Buffer.alloc(IMAGE_UPLOAD_MAX_BYTES + 1), 'too-large'],
  ])('refuses %s', async (_name, make, code) => {
    await expect(prepareImage('logo', await make(), 'image/png')).rejects.toMatchObject({ code });
  });
});
