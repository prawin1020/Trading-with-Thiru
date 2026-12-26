import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: 'tests/build-database.ts',
    testTimeout: 20_000, // For tests that hang. Several databases at once are slow on a small machine.
    maxConcurrency: 2, // The command line tests start a process each.
  },
});
