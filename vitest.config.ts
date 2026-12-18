import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@kabu-menu/shared': path.resolve(rootDir, 'packages/shared/src/index.ts'),
      '@': path.resolve(rootDir, 'apps/web/src'),
    },
  },
  test: {
    include: [
      'packages/shared/test/**/*.test.ts',
      'apps/server/test/**/*.test.ts',
      'apps/web/test/**/*.test.{ts,tsx}',
    ],
  },
});
