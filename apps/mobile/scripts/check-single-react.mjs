// The duplicate-React check of M3-MOB-01 (CI job `mobile`): in the mobile app's dependency graph,
// `react`, `react-native` and `react-dom` must each resolve to exactly ONE installed copy. Two copies of
// React in one bundle break hooks at runtime ("Invalid hook call"); React Native also refuses a React
// whose version differs from its renderer. The web app may use another React patch version: it is a
// different graph and never reaches the native bundle (metro.config.js pins these to the app's copy).
//
//   node scripts/check-single-react.mjs        (from apps/mobile; CI: pnpm --filter @assettracker/mobile check:react)
import { execFileSync } from 'node:child_process';

const PACKAGES = ['react', 'react-native', 'react-dom'];
const isWindows = process.platform === 'win32';

function installs(name) {
  const out = execFileSync(
    isWindows ? 'pnpm.cmd' : 'pnpm',
    ['--filter', '@assettracker/mobile', 'why', name, '--json', '--depth=10'],
    { encoding: 'utf8', shell: isWindows, maxBuffer: 256 * 1024 * 1024 },
  );
  const start = out.indexOf('[');
  const entries = start >= 0 ? JSON.parse(out.slice(start)) : [];
  return [...new Set(entries.filter((e) => e.name === name).map((e) => `${e.version}`))];
}

let failed = false;
const found = {};
for (const name of PACKAGES) {
  const versions = installs(name);
  found[name] = versions;
  if (versions.length !== 1) {
    failed = true;
    console.error(
      `FAIL ${name}: ${versions.length} versions in the mobile graph: ${versions.join(', ') || '(none)'}`,
    );
  } else {
    console.log(`ok   ${name}@${versions[0]} (one copy)`);
  }
}
// React Native ships a renderer built for one exact React version.
if (!failed && found.react[0] !== found['react-dom'][0]) {
  failed = true;
  console.error(`FAIL react ${found.react[0]} and react-dom ${found['react-dom'][0]} differ`);
}
process.exit(failed ? 1 : 0);
