import globals from 'globals';
import tseslint from 'typescript-eslint';
import { base } from '../../eslint.config.mjs';

/** The shared base plus React Native globals (`__DEV__`) and the CommonJS config files of Expo. */
export default tseslint.config(
  ...base,
  { ignores: ['dist-export/**', '.expo/**', 'expo-env.d.ts', 'scripts/fixtures/**'] },
  {
    languageOptions: { globals: { ...globals.node, ...globals.jest, __DEV__: 'readonly' } },
  },
  {
    files: ['*.js'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
