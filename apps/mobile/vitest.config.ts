import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@frs\/domain\/maps\//, replacement: here('../../packages/domain/maps/') },
      { find: '@frs/domain', replacement: here('../../packages/domain/src/index.ts') },
      { find: '@frs/application', replacement: here('../../packages/application/src/index.ts') },
      { find: '@frs/collection', replacement: here('../../recipes/collection.json') },
      { find: '@frs/changes', replacement: here('../../camera/x-e5/changes.json') },
      { find: /^zod$/, replacement: here('./node_modules/zod') },
    ],
  },
  test: { name: 'mobile', environment: 'node', include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'] },
});
