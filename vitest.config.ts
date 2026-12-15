import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/server/**/*.test.ts', 'tests/web/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'server/src/core/**/*.ts',
        'server/src/agents/**/*.ts',
        'server/src/providers/sseParser.ts',
        'server/src/providers/errors.ts',
        'web/src/lib/sanitize.ts',
        'web/src/lib/markdownStreaming.ts',
      ],
    },
  },
});
