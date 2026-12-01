import { LONGEST_SIDE, preparePhoto, QUALITY, resizeFor } from './photos';

// The mocks of jest.setup.js: an in-memory expo-file-system and an image manipulator that records its
// resize and save options.
const fs = jest.requireMock('expo-file-system').__fs as { files: Map<string, string> };

describe('downscale', () => {
  it('brings the longer side to 1600 px; a small picture is left as it is', () => {
    expect(LONGEST_SIDE).toBe(1600);
    expect(resizeFor(4032, 3024)).toEqual({ width: 1600 });
    expect(resizeFor(3024, 4032)).toEqual({ height: 1600 });
    expect(resizeFor(1600, 1200)).toBeNull();
    expect(resizeFor(800, 600)).toBeNull();
  });

  it('re-encodes as JPEG 0.8, keeps the file in the queue folder, reports its size', async () => {
    const photo = await preparePhoto({
      uri: 'file:///cache/camera.jpg',
      width: 4032,
      height: 3024,
    });
    expect(QUALITY).toBe(0.8);
    expect(photo.uri).toMatch(/\/doc\/outbox\/photos\/[0-9a-f-]+\.jpg$/);
    expect(fs.files.has(photo.uri)).toBe(true);
    expect(photo).toMatchObject({ contentType: 'image/jpeg', width: 1600, size: 300 });
    expect(photo.filename).toMatch(/^photo-[0-9a-f]{8}\.jpg$/);
    expect(photo.createKey).toMatch(/^[0-9a-f-]{36}$/);
  });
});
