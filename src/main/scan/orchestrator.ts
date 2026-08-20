import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  NodeFlag,
  type FsNode,
  type ScanProgress,
  type ScanSummary,
  type ScanTarget,
} from '@shared/types';
import { comparableKey, pathDepth } from '../utils/path';
import { annotateSafety } from './annotate';
import { isExcludedName, isExcludedPath, isSystemFile } from './exclusions';
import { attachSubtree } from './merge';
import { ScanPool, type PoolTask } from './pool';
import { DEFAULT_FILE_THRESHOLD, DEFAULT_MAX_DEPTH, type WalkProgress } from './walker';

/**
 * 검사 세션 오케스트레이션 (plan §5.5, FR-006~FR-009).
 *
 * 흐름:
 *   1) 루트의 직속 항목만 얕게 읽는다 (readdir 한 번)
 *   2) 하위 디렉터리 각각을 워커 작업으로 만든다
 *   3) 워커 결과를 루트 아래에 합친다
 *   4) 안전 등급을 입힌다
 *
 * `rootPath` 는 드라이브 루트든 임의 폴더든 상관없다 — 전체 검사와 폴더 검사가
 * 같은 코드 경로를 탄다 (FR-004).
 */

export type ScanOptions = {
  readonly fileThreshold?: number;
  readonly maxDepth?: number;
  readonly workerCount?: number;
  /** 테스트에서 별도 번들한 워커를 쓰기 위한 경로 (pool.ts 참고) */
  readonly workerPath?: string;
  /**
   * 진행률 보고.
   *
   * `sessionId` 를 페이로드에 실어 보낸다. 호출자가 `startScan` 의 반환값에서
   * 꺼내 쓰게 하면 안 된다 — `startScan` 은 반환하기 전에 이미 첫 진행률을
   * 발생시키므로, 반환값을 참조하는 콜백은 초기화 전 접근으로 터진다.
   */
  readonly onProgress?: (progress: ScanProgress) => void;
};

export type ScanRun = {
  readonly sessionId: string;
  readonly result: Promise<ScanOutcome>;
  /** 진행 중인 검사를 중단한다 (FR-007) */
  readonly cancel: () => void;
};

export type ScanOutcome = {
  readonly summary: ScanSummary;
  readonly nodes: FsNode[];
};

/** 진행률 전송 간격 (plan §5.5) */
const PROGRESS_INTERVAL_MS = 200;

function newNode(name: string, flags: number, parent: number): FsNode {
  return {
    name,
    size: 0,
    mtimeMs: 0,
    flags,
    parent,
    firstChild: -1,
    nextSibling: -1,
    otherFilesSize: 0,
    otherFilesCount: 0,
  };
}

export function startScan(target: ScanTarget, options: ScanOptions = {}): ScanRun {
  const sessionId = randomUUID();
  const startedAt = Date.now();
  const fileThreshold = options.fileThreshold ?? DEFAULT_FILE_THRESHOLD;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;

  let bytesFound = 0;
  let itemsSeen = 0;
  let lastProgressAt = 0;

  const emitProgress = (currentPath: string, force = false): void => {
    if (!options.onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = now;
    options.onProgress({ sessionId, currentPath, bytesFound, itemsSeen });
  };

  const pool = new ScanPool({
    fileThreshold,
    maxDepth,
    ...(options.workerCount !== undefined ? { workerCount: options.workerCount } : {}),
    ...(options.workerPath !== undefined ? { workerPath: options.workerPath } : {}),
    onProgress: (progress) => {
      // 워커들이 각자 누적한 값을 그대로 더하면 중복된다. 워커 진행률은
      // "현재 어디를 보고 있는지"를 알리는 용도로만 쓰고, 총량은 완료된
      // 서브트리 기준으로 센다.
      emitProgress(progress.currentPath);
    },
  });

  const result = execute();

  return {
    sessionId,
    result,
    cancel: () => pool.cancel(),
  };

  async function execute(): Promise<ScanOutcome> {
    const nodes: FsNode[] = [newNode(target.rootPath, NodeFlag.Directory, -1)];
    const root = nodes[0]!;

    let skippedCount = 0;
    let rootSize = 0;
    let rootMtime = 0;
    let otherFilesSize = 0;
    let otherFilesCount = 0;

    // ── 1) 루트의 직속 항목만 얕게 읽는다
    let entries: string[];
    try {
      entries = readdirSync(target.rootPath);
    } catch {
      root.flags |= NodeFlag.Inaccessible;
      return finish(nodes, 0, 1, true);
    }

    const atDriveRoot = pathDepth(target.rootPath) === 0;
    const tasks: PoolTask[] = [];
    const taskNames = new Map<number, string>();

    for (const name of entries) {
      if (isExcludedName(name, atDriveRoot)) continue;

      const full = join(target.rootPath, name);
      itemsSeen += 1;

      let stats;
      try {
        stats = lstatSync(full);
      } catch {
        skippedCount += 1;
        continue;
      }

      if (stats.isSymbolicLink()) {
        // 링크는 따라가지 않는다 (plan §5.2)
        const index = nodes.length;
        const link = newNode(name, NodeFlag.Link | (stats.isDirectory() ? NodeFlag.Directory : 0), 0);
        link.mtimeMs = stats.mtimeMs;
        nodes.push(link);
        linkAsChild(nodes, 0, index);
        if (rootMtime < stats.mtimeMs) rootMtime = stats.mtimeMs;
        continue;
      }

      if (stats.isDirectory()) {
        if (isExcludedPath(comparableKey(full))) continue;
        const id = tasks.length;
        tasks.push({ id, path: full });
        taskNames.set(id, name);
        continue;
      }

      if (!stats.isFile()) continue;

      rootSize += stats.size;
      bytesFound += stats.size;
      if (rootMtime < stats.mtimeMs) rootMtime = stats.mtimeMs;

      if (isSystemFile(name) || stats.size >= fileThreshold) {
        const index = nodes.length;
        const file = newNode(name, 0, 0);
        file.size = stats.size;
        file.mtimeMs = stats.mtimeMs;
        nodes.push(file);
        linkAsChild(nodes, 0, index);
      } else {
        otherFilesSize += stats.size;
        otherFilesCount += 1;
      }
    }

    emitProgress(target.rootPath, true);

    // ── 2~3) 워커에 분배하고 결과를 합친다
    const taskResults = await pool.run(tasks);

    for (const taskResult of taskResults) {
      const name = taskNames.get(taskResult.id);
      if (name === undefined) continue;

      skippedCount += taskResult.skippedCount;

      if (taskResult.nodes === null || taskResult.nodes.length === 0) {
        // 서브트리를 통째로 확인하지 못했다 — 자리는 남기되 확인 불가로 표시한다.
        // 숫자가 조용히 작게 나오는 것보다 모른다고 말하는 편이 낫다 (FR-008).
        const index = nodes.length;
        const placeholder = newNode(name, NodeFlag.Directory | NodeFlag.Inaccessible, 0);
        nodes.push(placeholder);
        linkAsChild(nodes, 0, index);
        continue;
      }

      // 워커가 돌려준 서브트리 루트의 이름은 전체 경로다. 표시용 이름으로 바꾼다.
      taskResult.nodes[0]!.name = name;

      const attached = attachSubtree(nodes, 0, taskResult.nodes);
      const subtree = nodes[attached]!;
      rootSize += subtree.size;
      bytesFound = Math.max(bytesFound, rootSize);
      if (rootMtime < subtree.mtimeMs) rootMtime = subtree.mtimeMs;
      emitProgress(join(target.rootPath, name));
    }

    root.size = rootSize;
    root.mtimeMs = rootMtime;
    root.otherFilesSize = otherFilesSize;
    root.otherFilesCount = otherFilesCount;

    return finish(nodes, rootSize, skippedCount, pool.canceled);
  }

  function finish(
    nodes: FsNode[],
    totalSize: number,
    skippedCount: number,
    canceled: boolean,
  ): ScanOutcome {
    // ── 4) 안전 등급 (T026, FR-023)
    annotateSafety(nodes, { rootPath: target.rootPath });

    emitProgress(target.rootPath, true);

    return {
      nodes,
      summary: {
        sessionId,
        target,
        startedAt,
        finishedAt: Date.now(),
        totalSize,
        nodeCount: nodes.length,
        skippedCount,
        canceled,
      },
    };
  }
}

/** 부모의 자식 목록 끝에 붙인다 */
function linkAsChild(nodes: FsNode[], parentIndex: number, childIndex: number): void {
  const parent = nodes[parentIndex]!;
  if (parent.firstChild === -1) {
    parent.firstChild = childIndex;
    return;
  }
  let cursor = parent.firstChild;
  while (nodes[cursor]!.nextSibling !== -1) cursor = nodes[cursor]!.nextSibling;
  nodes[cursor]!.nextSibling = childIndex;
}
