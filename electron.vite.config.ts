import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

const shared = resolve('src/shared');

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': shared },
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          // 순회 워커는 별도 엔트리로 나와야 Worker() 가 파일로 띄울 수 있다.
          // out/main/worker.js 로 나오며 pool.ts 가 __dirname 기준으로 찾는다.
          worker: resolve('src/main/scan/worker.ts'),
        },
        output: { format: 'cjs' },
      },
    },
  },

  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': shared },
    },
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
        // sandbox: true 인 preload 는 CommonJS 여야 한다 (plan §10.1)
        output: { format: 'cjs' },
      },
    },
  },

  renderer: {
    root: resolve('src/renderer'),
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': shared,
        '@renderer': resolve('src/renderer'),
      },
    },
    build: {
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html') },
      },
    },
  },
});
