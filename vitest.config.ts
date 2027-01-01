import { defineConfig } from 'vitest/config';

// Test files run in parallel on one database, so each test must create its own rows
// and must not count on tables being empty.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: 'test/global-setup.ts',
    // Some tests send dozens of requests with real password hashing.
    testTimeout: 20_000,
  },
});
