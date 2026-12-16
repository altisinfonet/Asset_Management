import type { BrowserContext, Page } from '@playwright/test';
import { expect, gotoApp, test, watchCsp } from './fixtures';

/**
 * SR-16 (AUDIT B.119): the Content Security Policy of the export lets each payment provider's REAL checkout open.
 * The mock build normally replaces the checkouts with stand-ins; `at-mock-provider-sdk` keeps them out, so the page
 * loads each provider's script from its real URL, which this test answers with a small stand-in that does what the
 * provider's script does in the page: a frame from the provider's checkout host, a request to its telemetry host, a
 * style element and an image (Razorpay, Paddle), or a form posted to a new tab (Cashfree); PayU is a form POST that
 * leaves the page. Nothing reaches the providers. Every request the policy refused would fail the test through the
 * fixture's console check, the server's report log and the explicit checks below.
 */

const STUB_HTML = (name: string) =>
  `<!doctype html><html lang="en"><title>${name}</title><p>${name} stand-in</p></html>`;

const RAZORPAY_JS = `
window.Razorpay = function (options) {
  this.open = function () {
    var style = document.createElement('style');
    style.textContent = '.razorpay-container{position:fixed;inset:0;background:rgba(0,0,0,.4)}';
    document.head.appendChild(style);
    var box = document.createElement('div');
    box.className = 'razorpay-container';
    box.setAttribute('style', 'z-index:2147483647');
    var logo = new Image();
    logo.src = 'https://cdn.razorpay.com/logo.svg';
    var frame = document.createElement('iframe');
    frame.title = 'Razorpay Checkout';
    frame.src = 'https://api.razorpay.com/v1/checkout/public?traffic_env=production';
    frame.onload = function () {
      document.documentElement.dataset.providerFrame = 'razorpay';
      fetch('https://lumberjack.razorpay.com/v1/track', { method: 'POST', mode: 'no-cors', body: '{}' })
        .catch(function () {})
        .then(function () { box.remove(); options.modal.ondismiss(); });
    };
    box.appendChild(frame);
    document.body.appendChild(box);
  };
};`;

const PADDLE_JS = `
(function () {
  var callback = null;
  window.Paddle = {
    Environment: { set: function () {} },
    Initialize: function (options) { callback = options.eventCallback; },
    Checkout: {
      open: function (options) {
        var style = document.createElement('style');
        style.textContent = '.paddle-frame{position:fixed;inset:0;border:0}';
        document.head.appendChild(style);
        var frame = document.createElement('iframe');
        frame.className = 'paddle-frame';
        frame.title = 'Paddle Checkout';
        frame.src = 'https://sandbox-buy.paddle.com/checkout?_ptxn=' + encodeURIComponent(options.transactionId);
        frame.onload = function () {
          document.documentElement.dataset.providerFrame = 'paddle';
          fetch('https://checkout-service.paddle.com/transaction-checkout', { mode: 'no-cors' })
            .catch(function () {})
            .then(function () { frame.remove(); callback && callback({ name: 'checkout.closed' }); });
        };
        document.body.appendChild(frame);
      }
    }
  };
})();`;

const CASHFREE_JS = `
window.Cashfree = function () {
  return {
    subscriptionsCheckout: function (options) {
      var form = document.createElement('form');
      form.method = 'POST';
      form.action = 'https://sandbox.cashfree.com/pg/view/sessions/checkout/subs';
      form.target = '_blank';
      var field = document.createElement('input');
      field.type = 'hidden';
      field.name = 'subsSessionId';
      field.value = options.subsSessionId;
      form.appendChild(field);
      document.body.appendChild(form);
      form.submit();
      form.remove();
      return Promise.resolve({ redirect: true });
    }
  };
};`;

/** Answers every provider URL the checkouts use; returns the URLs that were asked for. */
async function standIns(context: BrowserContext): Promise<string[]> {
  const seen: string[] = [];
  const js = (body: string) => ({
    status: 200,
    contentType: 'text/javascript; charset=utf-8',
    body,
  });
  const html = (name: string) => ({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: STUB_HTML(name),
  });
  await context.route(
    /^https:\/\/([a-z0-9-]+\.)*(razorpay\.com|paddle\.com|cashfree\.com|payu\.in)\//,
    async (route) => {
      const url = new URL(route.request().url());
      seen.push(`${url.origin}${url.pathname}`);
      if (url.href.startsWith('https://checkout.razorpay.com/v1/checkout.js'))
        return route.fulfill(js(RAZORPAY_JS));
      if (url.href.startsWith('https://cdn.paddle.com/paddle/v2/paddle.js'))
        return route.fulfill(js(PADDLE_JS));
      if (url.href.startsWith('https://sdk.cashfree.com/js/v3/cashfree.js'))
        return route.fulfill(js(CASHFREE_JS));
      if (url.pathname.endsWith('.svg'))
        return route.fulfill({
          status: 200,
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
        });
      if (route.request().resourceType() === 'document') return route.fulfill(html(url.hostname));
      return route.fulfill({ status: 204, body: '' });
    },
  );
  return seen;
}

async function useProvider(page: Page, provider: string): Promise<void> {
  await page.addInitScript((p) => {
    try {
      window.localStorage.setItem('at-mock-provider-sdk', '1');
      if (!window.localStorage.getItem('at-mock-plan')) {
        window.localStorage.setItem(
          'at-mock-plan',
          JSON.stringify({ plan: { key: 'free', provider: p, assetsInUse: 10 } }),
        );
      }
    } catch {
      // storage unavailable
    }
  }, provider);
}

/** The policy's refusals the page saw (the fixture fails on them too; listed here for a clear message). */
function refusals(page: Page): string[] {
  const out: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) out.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (/Content Security Policy/i.test(e.message)) out.push(e.message);
  });
  return out;
}

test.describe('the Content Security Policy lets each payment checkout open (SR-16)', () => {
  test('the page carries the policy: scripts by hash and from the providers only, no framing', async ({
    page,
  }) => {
    const response = await page.goto('/settings/plan/');
    const csp = response?.headers()['content-security-policy'] ?? '';
    expect(csp).toMatch(/^default-src 'none'; script-src 'self' 'wasm-unsafe-eval' /);
    expect(csp).toContain("'sha256-");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("frame-ancestors 'none'");
    const meta = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    // the header carries the page's own script policy, the same as its meta tag
    expect(csp).toContain(meta ?? 'missing meta tag');
  });

  test('Razorpay: checkout.js, its frame from api.razorpay.com, telemetry, styles and a logo', async ({
    page,
    context,
  }) => {
    const seen = await standIns(context);
    const refused = refusals(page);
    await useProvider(page, 'razorpay');
    await gotoApp(page, '/settings/plan');
    await page
      .getByTestId('plan-offer-starter')
      .getByRole('button', { name: 'Upgrade to Starter' })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-provider-frame', 'razorpay');
    await expect(page.getByTestId('plan-checkout-dismissed')).toBeVisible();
    expect(seen).toEqual(
      expect.arrayContaining([
        'https://checkout.razorpay.com/v1/checkout.js',
        'https://api.razorpay.com/v1/checkout/public',
        'https://lumberjack.razorpay.com/v1/track',
      ]),
    );
    expect(refused).toEqual([]);
  });

  test('Paddle: paddle.js, its overlay frame from sandbox-buy.paddle.com and its requests', async ({
    page,
    context,
  }) => {
    const seen = await standIns(context);
    const refused = refusals(page);
    await useProvider(page, 'paddle');
    await gotoApp(page, '/settings/plan');
    await page
      .getByTestId('plan-offer-starter')
      .getByRole('button', { name: /^(Upgrade to|Move to) Starter/ })
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-provider-frame', 'paddle');
    await expect(page.getByTestId('plan-checkout-dismissed')).toBeVisible();
    expect(seen).toEqual(
      expect.arrayContaining([
        'https://cdn.paddle.com/paddle/v2/paddle.js',
        'https://sandbox-buy.paddle.com/checkout',
        'https://checkout-service.paddle.com/transaction-checkout',
      ]),
    );
    expect(refused).toEqual([]);
  });

  test("Cashfree: cashfree.js posts the subscription form to Cashfree's page in a new tab", async ({
    page,
    context,
  }) => {
    const seen = await standIns(context);
    const refused = refusals(page);
    await useProvider(page, 'cashfree');
    await gotoApp(page, '/settings/plan');
    const popup = context.waitForEvent('page');
    await page
      .getByTestId('plan-offer-starter')
      .getByRole('button', { name: 'Upgrade to Starter' })
      .click();
    const tab = await popup;
    await expect(tab).toHaveURL('https://sandbox.cashfree.com/pg/view/sessions/checkout/subs');
    await tab.close();
    const wait = page.getByTestId('cashfree-wait');
    await expect(wait).toBeVisible();
    await wait.getByRole('button', { name: /cancel/i }).click();
    await expect(page.getByTestId('plan-checkout-dismissed')).toBeVisible();
    expect(seen).toEqual(
      expect.arrayContaining([
        'https://sdk.cashfree.com/js/v3/cashfree.js',
        'https://sandbox.cashfree.com/pg/view/sessions/checkout/subs',
      ]),
    );
    expect(refused).toEqual([]);
  });

  test("PayU: the checkout form posts to PayU's hosted page", async ({ page, context }) => {
    const seen = await standIns(context);
    const refused = refusals(page);
    await useProvider(page, 'payu');
    await gotoApp(page, '/settings/plan');
    await page
      .getByTestId('plan-offer-starter')
      .getByRole('button', { name: 'Upgrade to Starter' })
      .click();
    await expect(page).toHaveURL('https://test.payu.in/_payment');
    await expect(page.getByText('test.payu.in stand-in')).toBeVisible();
    expect(seen).toContain('https://test.payu.in/_payment');
    expect(refused).toEqual([]);
  });

  test('a script the policy does not name is refused (the policy is enforced, not only reported)', async ({
    browser,
  }) => {
    // a page of its own (not the fixture's, which fails on any violation): the refusal is the expected outcome
    const page = await browser.newPage();
    const refused = watchCsp(page);
    // marked, so the run's report check (scripts/lib/e2e-csp.mjs at the repository root) leaves these expected reports out
    await page.goto('/login/?csp-expected=1');
    const ran = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const inline = document.createElement('script');
          inline.textContent = 'window.__inlineRan = true;';
          document.head.appendChild(inline);
          const external = document.createElement('script');
          external.src = 'https://evil.example/x.js';
          external.onerror = () =>
            resolve(
              (window as unknown as { __inlineRan?: boolean }).__inlineRan
                ? 'inline ran'
                : 'blocked',
            );
          external.onload = () => resolve('external ran');
          document.head.appendChild(external);
        }),
    );
    expect(ran).toBe('blocked');
    await expect.poll(() => refused.length).toBeGreaterThanOrEqual(2);
    await page.close();
  });
});
