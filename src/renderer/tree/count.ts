import type { FsNode } from '@shared/types';

/**
 * 하위 항목 수 세기 (FR-028).
 *
 * 삭제 확인 대화상자에서 "몇 개를 지우는지" 보여주기 위해 필요하다.
 * 축약된 소용량 파일(plan 6.1절)도 세어야 실제 개수에 가까워진다 —
 * 개별 노드가 없다고 존재하지 않는 것은 아니다.
 */
export function countItems(nodes: readonly FsNode[], node: FsNode): number {
  const startIndex = nodes.indexOf(node);
  if (startIndex < 0) return 1;

  let count = 0;
  const stack = [startIndex];

  while (stack.length > 0) {
    const index = stack.pop()!;
    const current = nodes[index]!;
    count += 1 + current.otherFilesCount;

    for (let ci = current.firstChild; ci !== -1; ci = nodes[ci]!.nextSibling) {
      stack.push(ci);
    }
  }

  return count;
}
