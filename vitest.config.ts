import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/domain', 'packages/application', 'apps/desktop'],
    coverage: {
      provider: 'v8',
      // Globs are matched relative to each project's root. `npm run coverage` limits the run to the
      // domain and application projects, which carry the ≥ 90 % rule from the plan.
      include: ['src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/test-support.ts', '**/*.d.ts', '**/index.ts'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
