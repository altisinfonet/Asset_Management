// "Runs in Expo Go" check (founder decision 2026-11-30, ED-44): the app is tested on phones through Expo
// Go, which contains only the native modules bundled with its SDK. Every runtime dependency must
// therefore be one of:
//   - a native module Expo Go bundles, at a version the SDK accepts (expo's bundledNativeModules.json);
//   - pure JavaScript (no ios/, android/, expo-module.config.json, react-native.config.js): the
//     workspace packages and plain JS libraries.
// A dependency with native code that Expo Go does not bundle needs a development build: this fails.
//
//   node scripts/check-expo-go.mjs     (CI job `mobile`; `npx expo install --check` and expo-doctor add the online check)
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const require = createRequire(join(appDir, 'package.json'));
const expoDir = dirname(require.resolve('expo/package.json'));
const expoVersion = JSON.parse(readFileSync(join(expoDir, 'package.json'), 'utf8')).version;
const bundled = JSON.parse(readFileSync(join(expoDir, 'bundledNativeModules.json'), 'utf8'));

/** Minimal range check for the forms bundledNativeModules.json uses: `1.2.3`, `~1.2.3`, `^1.2.3`. */
export function satisfies(version, range) {
  const parse = (v) =>
    v
      .replace(/^[~^]/, '')
      .split('.')
      .map((n) => Number.parseInt(n, 10));
  const [a0, a1, a2] = parse(version);
  const [b0, b1, b2] = parse(range);
  const atLeast = a0 > b0 || (a0 === b0 && (a1 > b1 || (a1 === b1 && a2 >= b2)));
  if (range.startsWith('~')) return a0 === b0 && a1 === b1 && atLeast;
  if (range.startsWith('^')) return a0 === b0 && (b0 !== 0 || a1 === b1) && atLeast;
  return a0 === b0 && a1 === b1 && a2 === b2;
}

/** The installed directory (pnpm: the symlink in this app's node_modules; some packages hide package.json from `exports`). */
function packageDir(name) {
  return realpathSync(join(appDir, 'node_modules', ...name.split('/')));
}

function hasNativeCode(dir) {
  return ['ios', 'android', 'expo-module.config.json', 'react-native.config.js'].some((f) =>
    existsSync(join(dir, f)),
  );
}

const problems = [];
const report = [];
for (const name of Object.keys(pkg.dependencies)) {
  const dir = packageDir(name);
  const installed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  const range = bundled[name];
  if (name === 'expo') {
    report.push(`expo@${installed}: the SDK itself`);
  } else if (range) {
    if (satisfies(installed, range))
      report.push(`${name}@${installed}: bundled in Expo Go (${range})`);
    else
      problems.push(
        `${name}@${installed} is bundled in Expo Go SDK ${expoVersion} as ${range}: run npx expo install ${name}`,
      );
  } else if (hasNativeCode(dir)) {
    problems.push(
      `${name}@${installed} has native code that Expo Go (SDK ${expoVersion}) does not bundle: it would need a development build`,
    );
  } else {
    report.push(`${name}@${installed}: JavaScript only`);
  }
}

console.log(`Expo SDK ${expoVersion}`);
for (const line of report) console.log(`ok   ${line}`);
for (const line of problems) console.error(`FAIL ${line}`);
process.exit(problems.length ? 1 : 0);
