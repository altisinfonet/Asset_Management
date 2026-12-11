#!/usr/bin/env node
// @ts-check
/**
 * Copies the screenshots of the user guides (docs/guides/img) to public/help/img, where the help pages link them
 * (`/help/img/<file>`). Runs before `dev` and `build`; the copy is git-ignored (docs/guides is the one source).
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const from = path.resolve(here, '../../../docs/guides/img');
const to = path.resolve(here, '../public/help/img');

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
if (existsSync(from)) cpSync(from, to, { recursive: true });
console.log(`guide images: ${from} -> ${to}`);
