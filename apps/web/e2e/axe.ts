import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

// Evaluated through the DevTools protocol, not added as an inline <script>: the pages run under a Content Security
// Policy without 'unsafe-inline' (SR-16), which refuses a script tag the test adds.
const axeSource = readFileSync(require.resolve('axe-core'), 'utf8');

/** Run axe (WCAG 2.2 A/AA, including colour contrast) in the real browser; returns readable violations. */
export async function violations(page: Page): Promise<string[]> {
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            c: Document,
            o: object,
          ) => Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> }>;
        };
      }
    ).axe;
    const results = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
    return results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
  });
}
