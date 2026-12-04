import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    // long screen flows (type, save, reload) take more than the 5 s default when the suite runs in parallel;
    // the hosted CI runner is about twice as slow, so long wizard flows get 30 s there (15 s locally still
    // catches a real slowdown)
    testTimeout: process.env.CI ? 30_000 : 15_000,
  },
});
