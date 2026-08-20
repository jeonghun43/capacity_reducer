import type { FsNode } from '@shared/types';

/** 풀과 워커가 주고받는 메시지 (plan §5.5) */

export type WorkerInit = {
  /**
   * 취소 플래그를 담은 공유 메모리.
   *
   * 워커는 동기 순회 중이라 postMessage 를 받을 이벤트 루프 차례가 없다.
   * 그래서 취소는 메시지가 아니라 공유 메모리로 전한다 — 워커가 디렉터리마다
   * 이 값을 직접 읽는다.
   */
  readonly cancelBuffer: SharedArrayBuffer;
  readonly fileThreshold: number;
  readonly maxDepth: number;
};

export type TaskMessage = { readonly type: 'task'; readonly id: number; readonly path: string };

export type WorkerMessage =
  | {
      readonly type: 'progress';
      readonly currentPath: string;
      readonly bytesFound: number;
      readonly itemsSeen: number;
    }
  | {
      readonly type: 'result';
      readonly id: number;
      readonly nodes: FsNode[];
      readonly skippedCount: number;
      readonly canceled: boolean;
    }
  | {
      readonly type: 'failed';
      readonly id: number;
      readonly message: string;
    };

/** 취소 플래그의 인덱스 */
export const CANCEL_SLOT = 0;
