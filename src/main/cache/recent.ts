import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RecentEntry, ScanTarget } from '@shared/types';
import { comparableKey } from '../utils/path';

/**
 * 최근 검사 대상 목록 (T029, FR-037).
 *
 * 사용자가 "C 전체 → Downloads → 다시 C 전체"처럼 대상을 오갈 때
 * 경로를 다시 찾아 들어가지 않아도 되게 한다. 각 항목의 검사 결과는
 * store.ts 가 대상별로 따로 들고 있으므로(FR-036), 여기서 고르면
 * 재검사 없이 즉시 전환된다.
 */

/** 목록 상한. 넘어가면 오래된 것부터 버린다. */
export const MAX_RECENT = 20;

export type RecentList = {
  all: () => RecentEntry[];
  /** 검사가 끝날 때마다 호출한다. 같은 대상이 이미 있으면 맨 앞으로 올린다. */
  record: (entry: RecentEntry) => void;
  remove: (rootPath: string) => void;
};

export function createRecentList(baseDir: string): RecentList {
  const file = join(baseDir, 'index.json');

  const read = (): RecentEntry[] => {
    let raw: string;
    try {
      raw = readFileSync(file, 'utf8');
    } catch {
      return []; // 아직 아무것도 검사하지 않았다
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      // 손상된 항목은 조용히 버린다. 목록이 깨졌다고 앱이 못 뜨면 안 된다.
      return parsed.filter(
        (e): e is RecentEntry =>
          typeof e === 'object' && e !== null && typeof (e as RecentEntry).rootPath === 'string',
      );
    } catch {
      return [];
    }
  };

  const write = (entries: RecentEntry[]): void => {
    mkdirSync(baseDir, { recursive: true });
    writeFileSync(file, JSON.stringify(entries), 'utf8');
  };

  return {
    all: read,

    record(entry) {
      const key = comparableKey(entry.rootPath);
      // 같은 대상의 옛 기록을 걷어내고 맨 앞에 새로 넣는다 — 최신순 유지
      const rest = read().filter((e) => comparableKey(e.rootPath) !== key);
      write([entry, ...rest].slice(0, MAX_RECENT));
    },

    remove(rootPath) {
      const key = comparableKey(rootPath);
      write(read().filter((e) => comparableKey(e.rootPath) !== key));
    },
  };
}

/** 검사 요약으로부터 목록 항목을 만든다 */
export function toRecentEntry(
  target: ScanTarget,
  scannedAt: number,
  totalSize: number,
  nodeCount: number,
): RecentEntry {
  return {
    rootPath: target.rootPath,
    label: target.label,
    kind: target.kind,
    scannedAt,
    totalSize,
    nodeCount,
  };
}
