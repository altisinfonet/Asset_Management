import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { uid } from '../src/mocks/registry-fixtures';

/**
 * e2e runs against the static export built with the mock API (`pnpm build:mock`). Every app screen
 * sits behind the auth guard, so by default each test starts with a signed-in mock session (what
 * the HttpOnly cookie would be). Tests of the auth flows opt out with `test.use({ session: 'none' })`
 * or pick another account.
 */
export type SessionOption = 'none' | (typeof MOCK_ACCOUNTS)[keyof typeof MOCK_ACCOUNTS];

const STATE_KEY = 'at-mock-state';

export async function seedSession(page: Page, email: string): Promise<void> {
  await page.addInitScript(
    ({ key, email }) => {
      try {
        if (window.localStorage.getItem(key)) return; // keep what the app itself wrote since
        window.localStorage.setItem(
          key,
          JSON.stringify({
            session: {
              id: 'sess-e2e',
              email,
              csrf: 'csrf-e2e',
              mfaVerified: true,
              limited: false,
              createdAt: new Date().toISOString(),
            },
          }),
        );
      } catch {
        // storage unavailable
      }
    },
    { key: STATE_KEY, email },
  );
}

/**
 * SR-16 (AUDIT B.119): every page runs under the production Content Security Policy (the static server sends it,
 * the export carries its script hashes). A violation is logged by the browser as a console error that names the
 * policy; any such message fails the test that caused it. The static server also collects the reports of the whole
 * run and the global teardown fails the run when there is one (scripts/lib/e2e-csp.mjs at the repository root), for the specs that do not use
 * this fixture.
 */
export function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Content-Security-Policy/i.test(text)) violations.push(text);
  });
  return violations;
}

export const test = base.extend<{ session: SessionOption }>({
  session: [MOCK_ACCOUNTS.owner, { option: true }],
  page: async ({ page, session }, provide) => {
    const csp = watchCsp(page);
    if (session !== 'none') await seedSession(page, session);
    await provide(page);
    expect(csp, 'Content Security Policy violations').toEqual([]);
  },
});

/**
 * Open an app URL and wait until the auth guard has let the shell through (keyboard shortcuts
 * and the palette only exist once the shell is mounted).
 */
export async function gotoApp(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(page.locator('main#main')).toBeVisible();
}

/**
 * The visible `role="alert"` messages. Next.js keeps an alert element for route announcements
 * (`#__next-route-announcer__`, empty until a client navigation announces the new title, e.g.
 * "Sign in · Asset Tracker"), which would make a plain `getByRole('alert')` ambiguous: it is left out.
 */
export function alerts(page: Page): Locator {
  return page
    .getByRole('alert')
    .filter({ hasText: /\S/ })
    .and(page.locator(':not(#__next-route-announcer__)'));
}

/** Id of seeded asset number `n` in the mock registry (`AT-00124` is `assetId(124)`). */
export const assetId = (n: number) => uid('asset', n);

/**
 * Wait until nothing on the page is loading: no busy region (tables, skeleton screens) and no
 * skeleton blocks. Use before axe or screenshots so they see the real screen, not its placeholder.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('[data-skeleton]')).toHaveCount(0);
}

export { expect };
