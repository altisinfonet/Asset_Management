// Metro in the pnpm monorepo (M3-MOB-01, ED-44). Expo's default config already detects the workspace
// root (it watches the whole repository and resolves node_modules from the app and the root), and Metro
// follows pnpm's symlinks, so the isolated install (no `nodeLinker: hoisted`) works as is. The workspace
// packages (@assettracker/api-client, schemas, ui-tokens) are consumed from their built `dist/`.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Exactly one React and one React Native in the bundle: whichever file imports them (this app, a
// workspace package, a library), they resolve as if imported from this app. The web app in the same
// repository uses another React patch version; it must never leak into the native bundle.
const SINGLETONS = ['react', 'react-dom', 'react-native'];
const appOrigin = path.join(__dirname, 'package.json');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const singleton = SINGLETONS.some(
    (name) => moduleName === name || moduleName.startsWith(`${name}/`),
  );
  return context.resolveRequest(
    singleton ? { ...context, originModulePath: appOrigin } : context,
    moduleName,
    platform,
  );
};

module.exports = config;
