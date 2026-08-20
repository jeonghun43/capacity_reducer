import type { PreloadApi } from './index';

declare global {
  interface Window {
    /** preload 가 노출한 IPC 브리지. 허용된 채널만 호출할 수 있다. */
    readonly api: PreloadApi;
  }
}

export {};
