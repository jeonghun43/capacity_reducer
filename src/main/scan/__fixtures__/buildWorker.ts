import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * 테스트용 워커 번들.
 *
 * worker_threads 는 TypeScript 를 직접 실행하지 못한다. 실제 앱에서는
 * electron-vite 가 out/main/worker.js 를 만들어주지만, vitest 는 그 산출물에
 * 의존하지 않아야 한다 — 테스트를 돌리려고 먼저 빌드를 해야 한다면
 * 테스트가 빌드 상태에 좌우된다.
 *
 * 그래서 여기서 워커만 따로 번들한다. 실제 워커 코드를 그대로 쓰므로
 * 검증 대상은 동일하다.
 */

let bundled: { path: string; dir: string } | null = null;

export function buildTestWorker(): string {
  if (bundled) return bundled.path;

  const dir = mkdtempSync(join(tmpdir(), 'scan-worker-'));
  const outfile = join(dir, 'worker.cjs');

  buildSync({
    entryPoints: [resolve(__dirname, '../worker.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    // @shared 별칭은 번들러가 알아야 한다
    alias: { '@shared': resolve(__dirname, '../../../shared') },
    // resources/rules.json 을 런타임에 읽으므로 번들에 넣지 않는다
    external: ['electron'],
    logLevel: 'silent',
  });

  bundled = { path: outfile, dir };
  return outfile;
}

export function cleanupTestWorker(): void {
  if (!bundled) return;
  rmSync(bundled.dir, { recursive: true, force: true });
  bundled = null;
}
