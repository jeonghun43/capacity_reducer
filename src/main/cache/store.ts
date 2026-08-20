import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE_SCHEMA_VERSION, type CachedScan, type ScanTarget } from '@shared/types';
import { fromColumns, isColumnarNodes, toColumns, type ColumnarNodes } from '@shared/columnar';
import { cacheKeyFor } from '../utils/path';

/**
 * 검사 결과 캐시 (plan §9.1, FR-034~FR-037).
 *
 * 검사 대상마다 파일이 하나씩 생긴다. 파일명은 정규화된 경로의 해시라
 * 특정 폴더를 검사해도 이전의 전체 검사 결과가 날아가지 않는다 (FR-036).
 *
 * 저장 형식은 열 지향이다 — 이유는 @shared/columnar 참고.
 */

type CacheFile = {
  readonly schemaVersion: number;
  readonly target: ScanTarget;
  readonly scannedAt: number;
  readonly totalSize: number;
  readonly skippedCount: number;
  readonly columns: ColumnarNodes;
};

export type CacheStore = {
  save: (scan: Omit<CachedScan, 'schemaVersion'>) => void;
  load: (rootPath: string) => CachedScan | null;
  remove: (rootPath: string) => void;
  fileFor: (rootPath: string) => string;
};

export function createCacheStore(baseDir: string): CacheStore {
  const scansDir = join(baseDir, 'scans');

  const fileFor = (rootPath: string): string => join(scansDir, `${cacheKeyFor(rootPath)}.json`);

  return {
    fileFor,

    save(scan) {
      mkdirSync(scansDir, { recursive: true });
      const payload: CacheFile = {
        schemaVersion: CACHE_SCHEMA_VERSION,
        target: scan.target,
        scannedAt: scan.scannedAt,
        totalSize: scan.totalSize,
        skippedCount: scan.skippedCount,
        columns: toColumns(scan.nodes),
      };
      // 같은 대상을 두 번 검사하면 덮어쓴다 — 최신 결과만 의미가 있다
      writeFileSync(fileFor(scan.target.rootPath), JSON.stringify(payload), 'utf8');
    },

    load(rootPath) {
      let raw: string;
      try {
        raw = readFileSync(fileFor(rootPath), 'utf8');
      } catch {
        return null; // 캐시가 없는 것은 오류가 아니다
      }

      let parsed: CacheFile;
      try {
        parsed = JSON.parse(raw) as CacheFile;
      } catch {
        return null; // 깨진 파일은 없는 것으로 취급한다
      }

      // 스키마가 다르면 무시하고 재검사를 안내한다 (plan §9.1).
      // 억지로 읽어 잘못된 숫자를 보여주는 것보다 낫다.
      if (parsed.schemaVersion !== CACHE_SCHEMA_VERSION) return null;
      if (!isColumnarNodes(parsed.columns)) return null;

      return {
        schemaVersion: parsed.schemaVersion,
        target: parsed.target,
        scannedAt: parsed.scannedAt,
        totalSize: parsed.totalSize,
        skippedCount: parsed.skippedCount,
        nodes: fromColumns(parsed.columns),
      };
    },

    remove(rootPath) {
      rmSync(fileFor(rootPath), { force: true });
    },
  };
}
