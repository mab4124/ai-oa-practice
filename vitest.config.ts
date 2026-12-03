import { defineConfig } from 'vitest/config';

// Two projects:
//   unit   - fast, no external services. Always runs.
//   docker - exercises the real Docker engine. Each suite skips itself with a clear
//            message when the daemon or the AI OA Practice images are unavailable.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/test/unit/**/*.test.ts', 'apps/cli/test/**/*.test.ts'],
          environment: 'node',
          testTimeout: 20_000,
        },
      },
      {
        test: {
          name: 'docker',
          include: ['packages/*/test/docker/**/*.test.ts'],
          environment: 'node',
          testTimeout: 300_000,
          hookTimeout: 300_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
