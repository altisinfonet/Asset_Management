import { expect, test } from './fixtures';
import { readyAt } from './m2-helpers';

/**
 * "Open PDF" on a finished label sheet shows the PDF in a new tab instead of saving it (v0.2.8 close-out
 * of M2, moved here from lifecycle.spec.ts).
 *
 * Playwright's default headless browser (chromium-headless-shell) has no PDF viewer: it turns every PDF
 * navigation into a download, so with it the new tab never leaves about:blank whatever the app does
 * (the test failed on every run with the default browser, CI included). The full Chromium build in new
 * headless mode has the viewer, as the browsers people use do; `playwright install chromium` installs
 * both builds. The browser channel can only be chosen per file, hence this file.
 */
test.use({ channel: process.env.PW_CHANNEL || 'chromium' });

test('Open PDF shows the sheet in a new tab instead of saving it', async ({ page }) => {
  const asset = await readyAt(page, 8);
  await page.goto(`/assets/view?id=${asset.id}`);
  await page.getByRole('button', { name: 'Print labels' }).click();
  const dialog = page.getByRole('dialog', { name: /^Print label for / });
  await dialog.getByRole('button', { name: 'Generate PDF' }).click();
  const ready = dialog.getByTestId('labels-ready');
  await expect(ready).toBeVisible();
  // a download in ANY tab (the new one included) would mean the sheet was saved, not shown
  let downloaded = false;
  const noteDownload = () => {
    downloaded = true;
  };
  page.on('download', noteDownload);
  page.context().on('page', (opened) => opened.on('download', noteDownload));
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    ready.getByRole('button', { name: 'Open PDF' }).click(),
  ]);
  // the tab opens at once and is pointed at the PDF when its bytes have arrived (fetch, then a blob
  // URL): allow for a busy CI runner
  await expect.poll(() => tab.url(), { timeout: 15_000 }).toMatch(/^blob:/);
  await tab.waitForLoadState('load');
  expect(downloaded).toBe(false);
});
