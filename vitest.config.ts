import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@renderer': resolve('src/renderer'),
    },
  },
  test: {
    // Phase 2~4 의 검증 대상은 순수 로직이다 (plan §11).
    // Electron 창을 띄우는 E2E 는 v1 범위 밖.
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['node_modules/**', 'out/**', 'dist/**'],
    coverage: {
      include: ['src/main/**', 'src/renderer/tree/**', 'src/renderer/utils/**'],
    },
  },
});
