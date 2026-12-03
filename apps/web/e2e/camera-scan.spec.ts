import type { Page } from '@playwright/test';
import QRCode from 'qrcode';
import { expect, gotoApp, test } from './fixtures';
import { readyAsset } from './m2-helpers';
import { violations } from './axe';
import { loadApp, openStocktake, ROOM_101, shelfTags, startStocktake } from './stocktake-helpers';

/**
 * Web camera scanning (M3-WEB-01, ED-57) against the mock API. The camera is a canvas stream that the
 * test paints (a QR image made here with `qrcode`, or white for "nothing in view"), so every run sees
 * the same frames on any machine:
 *
 * - `decoder: 'zxing'` removes `BarcodeDetector`: the real ZXing WebAssembly fallback is loaded from the
 *   export (same origin) and decodes the painted QR, as on iOS Safari or Firefox.
 * - `decoder: 'native'` installs a stand-in `BarcodeDetector` that reports `window.__camera.code`, as
 *   Chrome on Android does with its own detector.
 */
interface CameraOptions {
  decoder: 'zxing' | 'native';
  deny?: boolean;
}

async function fakeCamera(page: Page, options: CameraOptions): Promise<void> {
  await page.addInitScript((opts: CameraOptions) => {
    const state = {
      image: null as HTMLImageElement | null,
      code: '',
      streams: [] as MediaStream[],
    };
    (window as unknown as { __camera: unknown }).__camera = {
      state,
      async show(dataUrl: string | null, code = '') {
        state.code = code;
        if (!dataUrl) {
          state.image = null;
          return;
        }
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        state.image = image;
      },
      live: () =>
        state.streams.filter((s) => s.getTracks().some((t) => t.readyState === 'live')).length,
    };
    const media = navigator.mediaDevices;
    if (!media) return;
    media.getUserMedia = async () => {
      if (opts.deny) throw new DOMException('Permission denied', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d')!;
      let tick = 0;
      const paint = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 640, 480);
        if (state.image) ctx.drawImage(state.image, 170, 90, 300, 300);
        // a changing corner pixel keeps the canvas stream producing frames
        ctx.fillStyle = tick++ % 2 ? '#ffffff' : '#fefefe';
        ctx.fillRect(0, 0, 1, 1);
      };
      paint();
      const timer = setInterval(paint, 50);
      const stream = canvas.captureStream(20);
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          clearInterval(timer);
          stop();
        };
      }
      state.streams.push(stream);
      return stream;
    };
    const win = window as unknown as Record<string, unknown>;
    if (opts.decoder === 'zxing') {
      delete win.BarcodeDetector;
    } else {
      win.BarcodeDetector = class {
        static async getSupportedFormats() {
          return ['qr_code', 'code_128', 'data_matrix', 'code_39', 'ean_13'];
        }
        async detect() {
          return state.code ? [{ rawValue: state.code, format: 'qr_code' }] : [];
        }
      };
    }
  }, options);
}

const show = (page: Page, dataUrl: string | null, code = '') =>
  page.evaluate(
    ([url, text]) =>
      (
        window as unknown as { __camera: { show: (u: string | null, c: string) => Promise<void> } }
      ).__camera.show(url, text),
    [dataUrl, code] as const,
  );
const liveStreams = (page: Page) =>
  page.evaluate(() => (window as unknown as { __camera: { live: () => number } }).__camera.live());
const qr = (text: string) => QRCode.toDataURL(text, { margin: 4, scale: 8 });

test.describe('camera scanning', () => {
  test('stocktake counting with the ZXing fallback: a QR in view counts once, the next one too', async ({
    page,
  }) => {
    await fakeCamera(page, { decoder: 'zxing' });
    await loadApp(page);
    const [first, second] = await shelfTags(page, ROOM_101, 2);
    const stocktake = await startStocktake(page, 'Camera count');
    await openStocktake(page, stocktake.id);

    const wasm = page.waitForResponse((res) =>
      /\/_next\/static\/media\/zxing_reader\..*\.wasm$/.test(res.url()),
    );
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan with camera' });
    await expect(dialog.getByText('Point the camera at the label')).toBeVisible();
    // the decoder comes from our own origin, never a CDN
    expect((await wasm).status()).toBe(200);
    const status = dialog.getByTestId('camera-scan-status');
    await expect(status).toHaveText('Looking for a code');
    expect(await violations(page)).toEqual([]);

    await show(page, await qr(first!));
    await expect(status).toContainText(`Found ${first}`);
    // held in view: read again and again by the decoder, counted once
    await page.waitForTimeout(1000);
    await expect(status).toContainText(`Found ${first}`); // not "already counted"
    await show(page, await qr(second!));
    await expect(status).toContainText(`Found ${second}`);
    await expect(page.getByTestId('stocktake-counts')).toContainText('Found 2');

    // the timings of the comparison, kept in the tab only
    await dialog.getByText('Scan timings').click();
    await expect(dialog.getByTestId('camera-scan-timings')).toContainText('Last 2:');
    await expect(dialog.getByTestId('camera-scan-timings')).toContainText('ZXing (WebAssembly)');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(() => liveStreams(page)).toBe(0);
    await expect(page.getByRole('button', { name: 'Scan with camera' })).toBeFocused();
  });

  test('scan panel with the browser detector: one read opens the asset and the camera goes off', async ({
    page,
  }) => {
    await fakeCamera(page, { decoder: 'native' });
    const asset = await readyAsset(page);
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'Scan assets' }).click();
    const panel = page.getByRole('dialog', { name: 'Scan assets' });
    await panel.getByRole('button', { name: 'Scan with camera' }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan with camera' });
    await expect(dialog.getByTestId('camera-scan-status')).toHaveText('Looking for a code');
    await show(page, null, asset.asset_tag);
    await expect(page.getByTestId('asset-tag')).toHaveText(asset.asset_tag);
    await expect(dialog).toBeHidden();
    await expect(panel).toBeHidden();
    await expect.poll(() => liveStreams(page)).toBe(0);
  });

  test('permission denied is said in plain words, with Try again', async ({ page }) => {
    await fakeCamera(page, { decoder: 'native', deny: true });
    await gotoApp(page, '/loaners/desk');
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    const dialog = page.getByRole('dialog', { name: 'Scan with camera' });
    await expect(dialog.getByText('Camera access is blocked')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
});
