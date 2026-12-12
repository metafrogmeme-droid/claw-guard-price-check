import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'scripts/**/*.test.mjs'],
    // CI rule: no key and no live network. The global fetch always rejects; every client takes its fetch as
    // an argument and tests hand it recorded fixtures. Any key the shell holds is replaced by a stub.
    setupFiles: ['./test-setup/no-network.ts', './test-setup/stub-keys.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Process entry points and the page's DOM glue only: they wire tested code (run.ts, server.ts, api.ts, demo.ts)
      // to the process, a socket and the page.
      exclude: ['src/cli/main.ts', 'src/mcp/main.ts', 'src/web/server.ts', 'src/web/browser/client.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 95, branches: 90, functions: 95, statements: 95 },
    },
  },
});
