import { z } from 'zod';

/**
 * SR-16 (AUDIT B.119): the web app runs under a Content Security Policy without `'unsafe-eval'`. zod compiles object
 * schemas with `new Function` when it may, and finds out by trying `Function("")` once: under the policy that try is
 * refused (zod then validates without it) but the browser reports a violation on every page that validates. The web
 * app calls this first, so zod never tries. The API (Node) keeps the faster compiled validation.
 */
export function validateWithoutEval(): void {
  z.config({ jitless: true });
}
