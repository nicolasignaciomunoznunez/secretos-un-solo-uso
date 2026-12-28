import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.js', 'cli/test/**/*.test.js', 'api/test/**/*.test.js'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
