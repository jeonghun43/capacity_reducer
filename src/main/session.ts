import { app } from 'electron';
import type { FsNode, ScanTarget } from '@shared/types';
import { createCacheStore, type CacheStore } from './cache/store';
import { createRecentList, type RecentList } from './cache/recent';
import type { ScanRun } from './scan/orchestrator';

/**
 * 앱 전역 상태 (T030).
 *
 * 검사 결과를 main 이 들고 있는 이유는 삭제 관문 때문이다. 삭제 요청이 오면
 * "지금 검사 중인 루트 안의 경로인가"를 확인해야 하는데(plan §8.2),
 * 그 기준을 렌더러가 알려주게 하면 검증의 의미가 없다.
 */

export type Session = {
  readonly sessionId: string;
  readonly target: ScanTarget;
  nodes: FsNode[];
  scannedAt: number;
  totalSize: number;
  skippedCount: number;
};

export type AppState = {
  readonly cache: CacheStore;
  readonly recent: RecentList;
  /** 현재 화면에 표시 중인 검사 결과 */
  current: Session | null;
  /** 진행 중인 검사 */
  running: ScanRun | null;
};

let state: AppState | null = null;

/** 캐시와 목록이 놓이는 디렉터리. %APPDATA%\reduce-capacity (plan §9.1) */
export function userDataDir(): string {
  return app.getPath('userData');
}

export function getState(): AppState {
  state ??= createState(userDataDir());
  return state;
}

/** 테스트에서 임의의 디렉터리를 쓰기 위한 진입점 */
export function createState(baseDir: string): AppState {
  return {
    cache: createCacheStore(baseDir),
    recent: createRecentList(baseDir),
    current: null,
    running: null,
  };
}

export function setState(next: AppState): void {
  state = next;
}
