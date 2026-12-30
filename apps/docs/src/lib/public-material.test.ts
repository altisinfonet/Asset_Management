import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { publicSpec, withoutOperatorRequests } from '../../scripts/lib/openapi-public.mjs';
import { getPage, listPages, type Page } from './content';
import { DEVELOPERS_DIR, POSTMAN_FILE } from './routes';

/**
 * What the site publishes never shows our internals: decision, audit and requirement ids, notes about who decided,
 * the operator console, server setting names, internal cookie names, tools, or "unreleased" left over after a release.
 * API field and value names (`operator_name`) and the `$AT_...` variables of the samples pass.
 */
const INTERNAL = [
  /\bED-\d+/,
  /\b[BM]\.\d+\b/,
  /\bM\d[- ](?:[A-Z]|wave)/,
  /\bAT-\d{3}\b(?!-)/,
  /\bF-\d+\b/,
  /founder exception|founder decision|founder'?s?\b(?<!Co-Founder)|lawyer brief|plan decision/i,
  /\boperator(?:s|['’]s|&#39;s)?\b|\/v1\/operator|x-operator/i,
  /\b(?!AT_|WEBHOOK_SECRET\b)[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*(?:ENABLED|MINUTES?|SECONDS|HOURS|DAYS|MONTHS|VERSION|URL|SECRET|ALLOWLIST|EMAIL|COUNTRY|PERCENT|CONCURRENT|SECURE|BASE|RESULTS)\b(?!\.)/,
  /at_operator|at_support|at_oidc|at_device/,
  /\bCI\b|PgBouncer|row-level security|pg-boss|Prisma|@assettracker/,
  /unreleased|development and tests/i,
  /\bAUDIT\b/,
];

function findings(where: string, text: string): string[] {
  return INTERNAL.flatMap((pattern) =>
    [...text.matchAll(new RegExp(pattern, `${pattern.flags}g`))].map(
      (hit) => `${where} [${hit[0]}]: ${text.slice(Math.max(0, hit.index - 50), hit.index + 50)}`,
    ),
  );
}

const LABELS = { copy: '', copyLabel: '', copied: '', anchor: '' };

describe('public material', () => {
  it('the guides, developer pages and changelog show nothing internal', () => {
    const pages: Page[] = [
      ...listPages('guides').map((p) => getPage('guides', p.slug, 'en', LABELS)!),
      ...listPages('developers').map((p) => getPage('developers', p.slug, 'en', LABELS)!),
      getPage('changelog', 'changelog', 'en', LABELS)!,
    ];
    expect(pages.flatMap((p) => findings(p.path, `${p.title}\n${p.html}`))).toEqual([]);
  });

  it('the published API description and Postman collection show nothing internal', () => {
    const spec = publicSpec(path.join(DEVELOPERS_DIR, '../engineering/openapi.yaml'));
    const collection = withoutOperatorRequests(JSON.parse(readFileSync(POSTMAN_FILE, 'utf8')));
    // one value per line, so that a finding shows its own text
    expect([
      ...findings('openapi.json', JSON.stringify(spec, null, 1)),
      ...findings('postman', JSON.stringify(collection, null, 1)),
    ]).toEqual([]);
  });
});
