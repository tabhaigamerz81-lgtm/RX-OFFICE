import { defineConfig } from 'vitest/config';

// Firestore rules tests run against the Firestore emulator (see `npm run test:rules`).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
