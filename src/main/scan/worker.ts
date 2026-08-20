import { parentPort, workerData } from 'node:worker_threads';
import { walk, type CancelToken } from './walker';
import { CANCEL_SLOT, type TaskMessage, type WorkerInit, type WorkerMessage } from './workerProtocol';

/**
 * 순회 워커 (plan §5.5).
 *
 * 서브트리 하나를 통째로 순회하고 평면 노드 배열을 돌려준다.
 * 한 번에 하나의 작업만 처리한다 — 순회가 동기 실행이라 어차피 병렬이 안 된다.
 */

const port = parentPort;
if (!port) throw new Error('워커 컨텍스트가 아닙니다.');

const init = workerData as WorkerInit;
const cancelFlag = new Int32Array(init.cancelBuffer);

/**
 * 공유 메모리를 읽는 취소 토큰.
 * AbortSignal 과 같은 모양이라 walker 는 차이를 모른다.
 */
const cancelToken: CancelToken = {
  get aborted(): boolean {
    return Atomics.load(cancelFlag, CANCEL_SLOT) === 1;
  },
};

const send = (message: WorkerMessage): void => port.postMessage(message);

port.on('message', (message: TaskMessage) => {
  if (message.type !== 'task') return;

  try {
    const result = walk(message.path, {
      fileThreshold: init.fileThreshold,
      maxDepth: init.maxDepth,
      signal: cancelToken,
      onProgress: (progress) => {
        send({
          type: 'progress',
          currentPath: progress.currentPath,
          bytesFound: progress.bytesFound,
          itemsSeen: progress.itemsSeen,
        });
      },
    });

    send({
      type: 'result',
      id: message.id,
      nodes: result.nodes,
      skippedCount: result.skippedCount,
      canceled: result.canceled,
    });
  } catch (error) {
    // 한 서브트리가 터져도 전체 검사를 무산시키지 않는다 (FR-008).
    // 풀이 이 항목을 "확인 불가"로 표시하고 넘어간다.
    send({
      type: 'failed',
      id: message.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
