import { cpus } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { FsNode } from '@shared/types';
import type { WalkProgress } from './walker';
import { CANCEL_SLOT, type TaskMessage, type WorkerInit, type WorkerMessage } from './workerProtocol';

/**
 * 순회 워커 풀 (plan §5.5).
 *
 * 워커 수는 코어 수의 절반이다. 이 작업은 디스크 I/O 바운드라 코어 수만큼
 * 띄워도 이득이 없고, 오히려 탐색기 등 다른 프로그램을 느리게 만든다.
 */

export type PoolTask = {
  readonly id: number;
  readonly path: string;
};

export type PoolTaskResult = {
  readonly id: number;
  /** 실패했으면 null */
  readonly nodes: FsNode[] | null;
  readonly skippedCount: number;
  readonly canceled: boolean;
};

export type PoolOptions = {
  readonly fileThreshold: number;
  readonly maxDepth: number;
  readonly onProgress?: (progress: WalkProgress) => void;
  readonly workerCount?: number;
  /**
   * 워커 스크립트 경로. 기본값은 빌드 산출물의 out/main/worker.js 다.
   * 테스트는 별도로 번들한 파일을 지정한다 — worker_threads 는 TypeScript 를
   * 직접 실행할 수 없기 때문이다.
   */
  readonly workerPath?: string;
};

export function defaultWorkerCount(): number {
  return Math.max(2, Math.floor(cpus().length / 2));
}

/** 빌드 산출물에서 워커 파일의 위치. main 과 같은 디렉터리에 나온다. */
export function defaultWorkerPath(): string {
  return join(__dirname, 'worker.js');
}

/**
 * 작업 목록을 워커들에게 나눠 처리한다.
 *
 * 취소는 공유 메모리 플래그로 전한다 (workerProtocol.ts 참고).
 * 워커가 동기 순회 중이면 메시지를 받지 못하기 때문이다.
 */
export class ScanPool {
  private readonly cancelBuffer = new SharedArrayBuffer(4);
  private readonly cancelFlag = new Int32Array(this.cancelBuffer);
  private readonly workers: Worker[] = [];
  private readonly options: PoolOptions;

  constructor(options: PoolOptions) {
    this.options = options;
  }

  /** 진행 중인 모든 순회를 중단시킨다 (FR-007) */
  cancel(): void {
    Atomics.store(this.cancelFlag, CANCEL_SLOT, 1);
  }

  get canceled(): boolean {
    return Atomics.load(this.cancelFlag, CANCEL_SLOT) === 1;
  }

  async run(tasks: readonly PoolTask[]): Promise<PoolTaskResult[]> {
    if (tasks.length === 0) return [];

    const count = Math.min(this.options.workerCount ?? defaultWorkerCount(), tasks.length);
    const queue = [...tasks];
    const results: PoolTaskResult[] = [];

    const init: WorkerInit = {
      cancelBuffer: this.cancelBuffer,
      fileThreshold: this.options.fileThreshold,
      maxDepth: this.options.maxDepth,
    };

    const runners = Array.from({ length: count }, () => this.spawnRunner(init, queue, results));

    try {
      await Promise.all(runners);
    } finally {
      await this.terminate();
    }

    return results;
  }

  /**
   * 워커 하나를 띄우고 큐가 빌 때까지 작업을 먹인다.
   *
   * 워커 하나당 동시에 한 작업만 처리한다 — 순회가 동기 실행이라
   * 여러 개를 던져봐야 순차 처리될 뿐이다.
   */
  private spawnRunner(
    init: WorkerInit,
    queue: PoolTask[],
    results: PoolTaskResult[],
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      const worker = new Worker(this.options.workerPath ?? defaultWorkerPath(), {
        workerData: init,
      });
      this.workers.push(worker);

      let current: PoolTask | null = null;

      const next = (): void => {
        if (this.canceled) {
          resolve();
          return;
        }
        const task = queue.shift();
        if (!task) {
          resolve();
          return;
        }
        current = task;
        worker.postMessage({ type: 'task', id: task.id, path: task.path } satisfies TaskMessage);
      };

      worker.on('message', (message: WorkerMessage) => {
        if (message.type === 'progress') {
          this.options.onProgress?.({
            currentPath: message.currentPath,
            bytesFound: message.bytesFound,
            itemsSeen: message.itemsSeen,
          });
          return;
        }

        if (message.type === 'result') {
          results.push({
            id: message.id,
            nodes: message.nodes,
            skippedCount: message.skippedCount,
            canceled: message.canceled,
          });
        } else {
          // 서브트리 하나가 실패해도 나머지는 계속한다 (FR-008)
          results.push({ id: message.id, nodes: null, skippedCount: 1, canceled: false });
        }
        next();
      });

      worker.on('error', () => {
        // 워커가 죽으면 처리 중이던 작업을 실패로 기록하고 이 러너를 끝낸다.
        // 큐에 남은 작업은 다른 러너가 가져간다.
        if (current) results.push({ id: current.id, nodes: null, skippedCount: 1, canceled: false });
        resolve();
      });

      worker.on('exit', () => resolve());

      next();
    });
  }

  private async terminate(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate().catch(() => undefined)));
    this.workers.length = 0;
  }
}
