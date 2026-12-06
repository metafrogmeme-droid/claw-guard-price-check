import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'scripts/**/*.test.mjs'],
    // CI rule: no key and no live network. The global fetch always rejects; every client takes its fetch as
    // an argument and tests hand it recorded fixtures.
    setupFiles: ['./test-setup/no-network.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 95, branches: 90, functions: 95, statements: 95 },
    },
  },
});
