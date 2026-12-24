import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

// Firestore rules and sync-query tests run against the Firestore emulator (see `npm run test:rules`).
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
