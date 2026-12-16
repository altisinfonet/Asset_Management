#!/usr/bin/env node
// @ts-check
/**
 * Copies what the documentation site serves as plain files into public/ (git-ignored; docs/ stays the one source).
 * Runs before `dev` and `build`:
 *
 *   docs/guides/img/*                                       -> public/guides/img/            (guide screenshots)
 *   docs/developers/asset-tracker.postman_collection.json   -> public/downloads/             (the Postman collection)
 *   docs/engineering/openapi.yaml, public part, as JSON     -> public/downloads/openapi.json (scripts/lib/openapi-public.mjs)
 *   node_modules/redoc/bundles/redoc.standalone.js          -> public/api-reference/         (the API reference renderer)
 *
 * The product name and the API address of the contract follow NEXT_PUBLIC_DOCS_PRODUCT_NAME / NEXT_PUBLIC_DOCS_API_URL
 * (docs.config.ts).
 */
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicSpec, withoutOperatorRequests } from './lib/openapi-public.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '..');
const docs = path.resolve(app, '../../docs');
const pub = path.join(app, 'public');
const require = createRequire(import.meta.url);

const fresh = (/** @type {string} */ dir) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
};

const images = fresh(path.join(pub, 'guides', 'img'));
if (existsSync(path.join(docs, 'guides', 'img')))
  cpSync(path.join(docs, 'guides', 'img'), images, { recursive: true });

const downloads = fresh(path.join(pub, 'downloads'));
// the published collection leaves out the operator console too (like the reference: scripts/lib/openapi-public.mjs)
const collection = JSON.parse(
  readFileSync(path.join(docs, 'developers', 'asset-tracker.postman_collection.json'), 'utf8'),
);
writeFileSync(
  path.join(downloads, 'asset-tracker.postman_collection.json'),
  `${JSON.stringify(withoutOperatorRequests(collection), null, 2)}\n`,
);
const spec = publicSpec(path.join(docs, 'engineering', 'openapi.yaml'), {
  productName: process.env.NEXT_PUBLIC_DOCS_PRODUCT_NAME?.trim() || undefined,
  apiUrl: process.env.NEXT_PUBLIC_DOCS_API_URL?.trim().replace(/\/+$/, '') || undefined,
});
writeFileSync(path.join(downloads, 'openapi.json'), JSON.stringify(spec));

const reference = fresh(path.join(pub, 'api-reference'));
const redoc = require.resolve('redoc/bundles/redoc.standalone.js');
copyFileSync(redoc, path.join(reference, 'redoc.standalone.js'));
copyFileSync(`${redoc}.LICENSE.txt`, path.join(reference, 'redoc.standalone.js.LICENSE.txt'));

const operations = Object.values(spec.paths).reduce(
  (n, item) => n + ['get', 'post', 'put', 'patch', 'delete'].filter((m) => item[m]).length,
  0,
);
console.log(
  `docs assets: guide images, Postman collection, openapi.json (${operations} operations), Redoc`,
);
