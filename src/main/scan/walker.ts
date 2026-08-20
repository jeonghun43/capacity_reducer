import { lstatSync, readdirSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { NodeFlag, type FsNode } from '@shared/types';
import { comparableKey, pathDepth } from '../utils/path';
import { isExcludedName, isExcludedPath, isSystemFile } from './exclusions';

/**
 * 디렉터리 순회 (plan §5, §6.1).
 *
 * 결과는 중첩 객체가 아니라 **평면 배열 + 인덱스 링크**다. 전체 드라이브에서
 * 노드가 수만 개가 되므로 직렬화 비용과 GC 압력이 중요하다.
 */

/** 이 크기 미만의 파일은 개별 노드로 만들지 않고 부모에 합산한다 (plan §6.1) */
export const DEFAULT_FILE_THRESHOLD = 10 * 1024 * 1024;

/** 재귀 깊이 상한. 링크 방어가 뚫려도 여기서 멈춘다. */
export const DEFAULT_MAX_DEPTH = 64;

export type WalkProgress = {
  readonly currentPath: string;
  readonly bytesFound: number;
  readonly itemsSeen: number;
};

/**
 * 취소 신호.
 *
 * `AbortSignal` 로 못 박지 않는 이유: 워커는 동기 순회 중이라 메시지를 받을
 * 이벤트 루프 차례가 없다. 그래서 워커 쪽에서는 SharedArrayBuffer 를 읽는
 * 객체를 넘긴다 (pool.ts). `AbortSignal` 도 이 모양을 만족하므로
 * 테스트와 단일 스레드 경로에서는 그대로 쓸 수 있다.
 */
export type CancelToken = { readonly aborted: boolean };

export type WalkOptions = {
  /** 개별 노드로 남길 파일의 최소 크기 */
  readonly fileThreshold?: number;
  readonly maxDepth?: number;
  readonly onProgress?: (progress: WalkProgress) => void;
  readonly signal?: CancelToken;
};

export type WalkResult = {
  readonly nodes: FsNode[];
  readonly totalSize: number;
  /** 권한 등의 이유로 확인하지 못한 항목 수 (FR-009) */
  readonly skippedCount: number;
  readonly canceled: boolean;
};

type WalkState = {
  readonly nodes: FsNode[];
  readonly threshold: number;
  readonly maxDepth: number;
  readonly signal: CancelToken | undefined;
  readonly onProgress: ((p: WalkProgress) => void) | undefined;
  /** 이미 들어간 디렉터리의 dev:ino. 링크 방어의 두 번째 층 (plan §5.2) */
  readonly visited: Set<string>;
  skippedCount: number;
  itemsSeen: number;
  bytesFound: number;
  canceled: boolean;
  lastProgressAt: number;
};

/** 진행률 전송 간격. 파일마다 보내면 IPC 가 병목이 된다 (plan §5.5). */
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

/**
 * 자식을 목록 끝에 붙인다. 순서는 발견 순이며 정렬은 렌더러가 한다.
 *
 * 호출자가 **직전 자식의 인덱스를 넘겨준다.** 목록을 매번 처음부터 훑으면
 * 자식이 N 개인 디렉터리에서 O(N²) 이 된다 — C:\Windows\WinSxS 처럼 직속
 * 자식이 수만 개인 디렉터리에서 이것만으로 검사가 수십 분을 넘긴다.
 *
 * @returns 새로 붙은 자식의 인덱스 (다음 호출의 `lastChild` 로 넘긴다)
 */
function linkChild(
  nodes: FsNode[],
  parentIndex: number,
  childIndex: number,
  lastChild: number,
): number {
  if (lastChild === -1) {
    nodes[parentIndex]!.firstChild = childIndex;
  } else {
    nodes[lastChild]!.nextSibling = childIndex;
  }
  return childIndex;
}

/**
 * 링크(junction/symlink)인지.
 *
 * Windows 의 `C:\Users\<user>\AppData\Local\Application Data` 는 자기 자신을
 * 가리키는 junction 이다. 따라 들어가면 무한 루프에 빠지거나 경로 길이 한계에서
 * 터진다. `Documents and Settings`, `My Documents` 도 같은 종류다.
 *
 * Node 는 junction 과 symlink 를 모두 `isSymbolicLink()` 로 판별한다.
 * readdir 의 Dirent 대신 lstat 결과를 보는 이유는, 어차피 크기와 mtime 때문에
 * lstat 을 해야 하고 그쪽이 판별이 확실하기 때문이다.
 */
const isLink = (stats: Stats): boolean => stats.isSymbolicLink();

/** 같은 디렉터리에 두 번 들어가지 않게 하는 키 */
function identityKey(stats: Stats): string | null {
  // ino 가 0 이면 신뢰할 수 없다 (일부 파일시스템)
  if (stats.ino === 0) return null;
  return `${stats.dev}:${stats.ino}`;
}

function reportProgress(state: WalkState, currentPath: string, force = false): void {
  if (!state.onProgress) return;
  const now = Date.now();
  if (!force && now - state.lastProgressAt < PROGRESS_INTERVAL_MS) return;
  state.lastProgressAt = now;
  state.onProgress({
    currentPath,
    bytesFound: state.bytesFound,
    itemsSeen: state.itemsSeen,
  });
}

/**
 * 디렉터리 하나를 순회하고 자신의 집계값을 부모에 올린다.
 *
 * 반환값은 이 노드의 최종 크기와 하위 트리 mtime 최댓값이다.
 */
function walkDir(state: WalkState, dirPath: string, nodeIndex: number, depth: number): void {
  if (state.signal?.aborted) {
    state.canceled = true;
    return;
  }

  if (depth >= state.maxDepth) return;

  const self = state.nodes[nodeIndex]!;

  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    // FR-008: 이 노드만 확인 불가로 표시하고 순회를 계속한다.
    // 전체를 중단하면 10분짜리 검사가 시스템 폴더 하나 때문에 무산된다.
    self.flags |= NodeFlag.Inaccessible;
    state.skippedCount += 1;
    return;
  }

  const atDriveRoot = pathDepth(dirPath) === 0;
  let size = 0;
  let otherFilesSize = 0;
  let otherFilesCount = 0;

  // FR-019 는 폴더의 마지막 수정을 "그 아래 모든 내용물 중 가장 최근 값"으로
  // 정의한다. 폴더 **자신의** mtime 은 여기에 넣지 않는다.
  //
  // 왜냐하면 디렉터리 자신의 mtime 은 직속 자식이 추가·삭제될 때 갱신되므로,
  // 5년 된 자료를 오늘 다른 곳에서 복사해 넣기만 해도 "오늘"이 되어버린다.
  // 사용자가 알고 싶은 것은 "이 안의 내용을 마지막으로 만진 게 언제인가"이지
  // "이 폴더를 마지막으로 재배치한 게 언제인가"가 아니다.
  //
  // 하위가 아예 없는 빈 폴더에서만 자신의 mtime 으로 되돌아간다.
  const ownMtimeMs = self.mtimeMs;
  let mtimeMs = 0;
  // 직전에 붙인 자식. 목록 끝을 O(1) 로 찾기 위한 커서다.
  let lastChild = -1;

  for (const name of entries) {
    if (state.signal?.aborted) {
      state.canceled = true;
      break;
    }

    if (isExcludedName(name, atDriveRoot)) continue;

    const full = join(dirPath, name);
    state.itemsSeen += 1;

    let stats: Stats;
    try {
      stats = lstatSync(full);
    } catch {
      // ENOENT 는 오류가 아니다 — 긴 검사 중 다른 프로그램이 파일을 지우는 일은
      // 정상적으로 흔하다. EACCES/EPERM/EBUSY 도 여기로 온다.
      state.skippedCount += 1;
      continue;
    }

    // ── 링크: 크기 0 으로 기록만 하고 따라가지 않는다 (plan §5.2)
    if (isLink(stats)) {
      if (mtimeMs < stats.mtimeMs) mtimeMs = stats.mtimeMs;
      const linkIndex = state.nodes.length;
      const link = newNode(name, NodeFlag.Link | (stats.isDirectory() ? NodeFlag.Directory : 0), nodeIndex);
      link.mtimeMs = stats.mtimeMs;
      state.nodes.push(link);
      lastChild = linkChild(state.nodes, nodeIndex, linkIndex, lastChild);
      continue;
    }

    // ── 디렉터리
    if (stats.isDirectory()) {
      if (isExcludedPath(comparableKey(full))) continue;

      const key = identityKey(stats);
      if (key !== null) {
        if (state.visited.has(key)) continue; // 이미 들어간 곳 — 중복 계산 방지
        state.visited.add(key);
      }

      const childIndex = state.nodes.length;
      const child = newNode(name, NodeFlag.Directory, nodeIndex);
      child.mtimeMs = stats.mtimeMs;
      state.nodes.push(child);
      lastChild = linkChild(state.nodes, nodeIndex, childIndex, lastChild);

      reportProgress(state, full);
      walkDir(state, full, childIndex, depth + 1);

      const built = state.nodes[childIndex]!;
      size += built.size;
      if (mtimeMs < built.mtimeMs) mtimeMs = built.mtimeMs;
      continue;
    }

    // ── 파일
    if (!stats.isFile()) continue; // 소켓·FIFO 등은 무시

    const fileSize = stats.size;
    size += fileSize;
    state.bytesFound += fileSize;
    // 축약되는 소용량 파일의 mtime 도 폴더 집계에 반영된다 (FR-019)
    if (mtimeMs < stats.mtimeMs) mtimeMs = stats.mtimeMs;

    if (isSystemFile(name) || fileSize >= state.threshold) {
      // 큰 파일과 시스템 파일은 개별 노드로 남긴다.
      // 시스템 파일은 작아도 사용자가 정체를 궁금해하므로 보여준다.
      const fileIndex = state.nodes.length;
      const node = newNode(name, 0, nodeIndex);
      node.size = fileSize;
      node.mtimeMs = stats.mtimeMs;
      state.nodes.push(node);
      lastChild = linkChild(state.nodes, nodeIndex, fileIndex, lastChild);
    } else {
      // plan §6.1: 임계값 미만은 합산만 한다. 사용자의 목표는 GB 단위 폴더를
      // 찾는 것이므로 작은 파일의 개별 표시는 가치가 없고 메모리만 먹는다.
      otherFilesSize += fileSize;
      otherFilesCount += 1;
    }
  }

  self.size = size;
  // 내용물이 하나도 없었을 때만 폴더 자신의 mtime 으로 되돌아간다
  self.mtimeMs = mtimeMs > 0 ? mtimeMs : ownMtimeMs;
  self.otherFilesSize = otherFilesSize;
  self.otherFilesCount = otherFilesCount;
}

/**
 * 한 경로를 순회한다.
 *
 * `rootPath` 는 드라이브 루트든 임의의 폴더든 상관없다 — 전체 검사와 폴더 검사가
 * 같은 코드 경로를 탄다 (FR-004).
 */
export function walk(rootPath: string, options: WalkOptions): WalkResult {
  const state: WalkState = {
    nodes: [],
    threshold: options.fileThreshold ?? DEFAULT_FILE_THRESHOLD,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
    signal: options.signal,
    onProgress: options.onProgress,
    visited: new Set<string>(),
    skippedCount: 0,
    itemsSeen: 0,
    bytesFound: 0,
    canceled: false,
    lastProgressAt: 0,
  };

  const root = newNode(rootPath, NodeFlag.Directory, -1);
  state.nodes.push(root);

  try {
    const stats = lstatSync(rootPath);
    root.mtimeMs = stats.mtimeMs;
    const key = identityKey(stats);
    if (key !== null) state.visited.add(key);
  } catch {
    root.flags |= NodeFlag.Inaccessible;
    state.skippedCount += 1;
  }

  if (state.signal?.aborted) {
    state.canceled = true;
  } else {
    walkDir(state, rootPath, 0, 0);
  }

  reportProgress(state, rootPath, true);

  return {
    nodes: state.nodes,
    totalSize: state.nodes[0]!.size,
    skippedCount: state.skippedCount,
    canceled: state.canceled,
  };
}
