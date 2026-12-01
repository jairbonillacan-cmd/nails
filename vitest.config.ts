import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(import.meta.dirname, 'src') },
      {
        find: /^(\.\.?\/)+\.open-next\/worker\.js$/,
        replacement: path.resolve(import.meta.dirname, 'scripts/vitest/open-next-worker.stub.mjs'),
      },
    ],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./scripts/vitest/isolate-demo-db.mjs'],
  },
});
