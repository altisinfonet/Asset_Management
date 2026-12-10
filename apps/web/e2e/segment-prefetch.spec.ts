import { expect, gotoApp, test } from './fixtures';

/**
 * Segment-prefetch files of the static export (ADR-0002 "Segment prefetch files"). Under `output: 'export'` the
 * client prefetches every visible link as `<route>/__next.<seg1>.<seg2>...<segN>.txt`; the Windows build of
 * Next 16.4 writes those files nested (`__next.<seg1>/<seg2>/.../<segN>.txt`), and the local static server maps
 * the flat name to them. Before the mapping every visible link logged a 404 and the router fell back to a full
 * page navigation.
 *
 * `next dev` serves the pages with headers instead of files (no `__next.` request is ever sent), so the dev
 * target has nothing to check here.
 */
test.skip(process.env.E2E_TARGET === 'dev', 'next dev prefetches with headers, not segment files');

test('prefetching the visible links never 404s, and a prefetched navigation stays a soft navigation', async ({
  page,
}) => {
  const seen: { url: string; status: number }[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (/\/__next\.[^/]+\.txt$/.test(url.pathname)) {
      seen.push({ url: url.pathname, status: response.status() });
    }
  });

  // the page of the founder's report: the settings sidebar and the main menu are all visible <Link>s
  await gotoApp(page, '/settings/plan');
  const links = await page
    .locator('a[href^="/"]')
    .evaluateAll((anchors) => new Set(anchors.map((a) => a.getAttribute('href'))).size);
  expect(links).toBeGreaterThan(10);

  // multi-segment names are the ones that used to fail: `__next.!KGFwcCk.assets.__PAGE__.txt` and the like
  await expect
    .poll(() => seen.filter((r) => r.url.split('/').pop()!.split('.').length > 4).length, {
      timeout: 15_000,
    })
    .toBeGreaterThan(5);
  // let the rest of the viewport's prefetches finish
  await page.waitForLoadState('networkidle');

  expect(seen.filter((r) => r.status !== 200)).toEqual([]);

  // a navigation to a prefetched route is handled by the client router: the document is not reloaded
  await page.evaluate(() => {
    (window as unknown as { __softNav: number }).__softNav = 1;
  });
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Locations' })
    .click();
  await expect(page).toHaveURL(/\/locations\/?$/);
  await expect(page.locator('main#main')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __softNav?: number }).__softNav)).toBe(
    1,
  );
  expect(seen.filter((r) => r.status !== 200)).toEqual([]);
});
