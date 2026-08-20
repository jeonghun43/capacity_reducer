import type { FsNode } from '@shared/types';

/**
 * 삭제 후 트리 갱신 (T048, FR-031).
 *
 * 전체를 다시 계산하지 않는다. 조상 경로만 따라 올라가며 크기를 빼면
 * O(깊이) 로 끝난다 (plan 8.3절). 25만 노드에서 전체 재계산은 눈에 띄게 멈춘다.
 */

export type RemoveResult = {
  readonly nodes: FsNode[];
  /** 실제로 줄어든 바이트 수 */
  readonly freedBytes: number;
};

/**
 * 한 노드를 트리에서 떼어내고 조상들의 크기를 줄인다.
 *
 * 노드 자체는 배열에서 지우지 않는다. 인덱스를 지우면 나머지 모든 인덱스가
 * 밀려서 부모/형제 링크를 전부 다시 써야 하기 때문이다. 부모의 자식 목록에서만
 * 빼면 화면에서 사라지고, 남은 고아 노드는 다음 검사에서 정리된다.
 */
export function removeNode(nodes: readonly FsNode[], index: number): RemoveResult {
  if (index <= 0 || index >= nodes.length) {
    return { nodes: nodes as FsNode[], freedBytes: 0 };
  }

  // React 가 변화를 알아채도록 새 배열을 만든다. 얕은 복사이므로 25만 개라도
  // 참조 복사 한 번이고, 손대는 노드만 새 객체로 바꾼다.
  const next = nodes.slice();
  const target = next[index]!;
  const freedBytes = target.size;
  const parentIndex = target.parent;

  if (parentIndex === -1) return { nodes: next, freedBytes: 0 };

  // 부모의 자식 목록에서 떼어낸다
  const parent = { ...next[parentIndex]! };
  next[parentIndex] = parent;

  if (parent.firstChild === index) {
    parent.firstChild = target.nextSibling;
  } else {
    let cursor = parent.firstChild;
    while (cursor !== -1 && next[cursor]!.nextSibling !== index) {
      cursor = next[cursor]!.nextSibling;
    }
    if (cursor !== -1) {
      const prev = { ...next[cursor]! };
      prev.nextSibling = target.nextSibling;
      next[cursor] = prev;
    }
  }

  // 조상 크기 감산 (FR-031)
  let ancestor = parentIndex;
  while (ancestor !== -1) {
    const updated = { ...next[ancestor]! };
    updated.size = Math.max(0, updated.size - freedBytes);
    next[ancestor] = updated;
    ancestor = updated.parent;
  }

  // 떼어낸 노드는 고아로 남는다. 링크를 끊어 두어 실수로 다시 걸리지 않게 한다.
  next[index] = { ...target, parent: -1, nextSibling: -1 };

  return { nodes: next, freedBytes };
}

/** 형제들 중 최댓값. 비율 막대의 기준이 된다 (FR-014). */
export function maxSiblingSize(nodes: readonly FsNode[], parentIndex: number): number {
  let max = 0;
  for (let i = nodes[parentIndex]?.firstChild ?? -1; i !== -1; i = nodes[i]!.nextSibling) {
    if (nodes[i]!.size > max) max = nodes[i]!.size;
  }
  return max;
}
