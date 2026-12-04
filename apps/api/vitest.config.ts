import { defineConfig } from 'vitest/config';

// Integration tests run against a dedicated `aegis_test` database on the compose Postgres (never the dev world).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/globalSetup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
