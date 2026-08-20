import type { FsNode } from '@shared/types';
import { computeVisibility, NO_FILTER, type FilterConfig } from './filter';
import { DEFAULT_SORT, makeComparator, type SortConfig } from './sort';

/**
 * 평면 노드 배열 → 화면 행 목록 (T037, FR-016).
 *
 * **펼쳐진 노드만** 행으로 만든다. 전체가 25만 노드여도 접혀 있으면
 * 행은 수십 개뿐이므로, 가상 스크롤이 다뤄야 할 양이 화면에 비례한다.
 */

export type Row =
  | { readonly kind: 'node'; readonly index: number; readonly depth: number }
  /** 축약된 소용량 파일 묶음 (plan §6.1, FR-042 표시용) */
  | { readonly kind: 'other'; readonly parentIndex: number; readonly depth: number };

export type ProjectionInput = {
  readonly nodes: readonly FsNode[];
  readonly expanded: ReadonlySet<number>;
  readonly sort?: SortConfig;
  readonly filter?: FilterConfig;
  readonly now?: number;
};

export type Projection = {
  readonly rows: Row[];
  /** 필터 적용 후 각 노드의 표시 여부. 강조 표시와 개수 집계에 쓴다. */
  readonly visible: Uint8Array;
};

/**
 * 한 노드의 자식들을 정렬해서 돌려준다.
 *
 * 연결 리스트를 배열로 펴고 정렬하는 비용이 있으므로 캐시에 담는다.
 * 같은 폴더를 접었다 폈다 해도 다시 정렬하지 않는다.
 */
function sortedChildren(
  nodes: readonly FsNode[],
  parentIndex: number,
  comparator: (a: FsNode, b: FsNode) => number,
  visible: Uint8Array,
  cache: Map<number, number[]>,
): number[] {
  const cached = cache.get(parentIndex);
  if (cached) return cached;

  const indices: number[] = [];
  for (let i = nodes[parentIndex]!.firstChild; i !== -1; i = nodes[i]!.nextSibling) {
    if (visible[i] === 1) indices.push(i);
  }
  indices.sort((a, b) => comparator(nodes[a]!, nodes[b]!));

  cache.set(parentIndex, indices);
  return indices;
}

export function project(input: ProjectionInput): Projection {
  const { nodes, expanded } = input;
  const rows: Row[] = [];

  if (nodes.length === 0) return { rows, visible: new Uint8Array(0) };

  const filter = input.filter ?? NO_FILTER;
  const visible = computeVisibility(nodes, filter, input.now);
  const comparator = makeComparator(input.sort ?? DEFAULT_SORT);
  const cache = new Map<number, number[]>();

  /** 스택에 자식들을 역순으로 넣어 pop 순서가 정렬 순서가 되게 한다 */
  const pushChildren = (stack: Row[], parentIndex: number, depth: number): void => {
    const node = nodes[parentIndex]!;

    // 축약된 소용량 파일 줄은 자식들 **뒤**에 와야 하므로 먼저 넣는다
    if (node.otherFilesCount > 0) {
      stack.push({ kind: 'other', parentIndex, depth });
    }

    const children = sortedChildren(nodes, parentIndex, comparator, visible, cache);
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ kind: 'node', index: children[i]!, depth });
    }
  };

  // 루트 자신은 행으로 만들지 않는다. 탐색기처럼 그 안의 항목부터 보여준다.
  const stack: Row[] = [];
  pushChildren(stack, 0, 0);

  while (stack.length > 0) {
    const row = stack.pop()!;
    rows.push(row);

    if (row.kind !== 'node') continue;
    if (!expanded.has(row.index)) continue;

    pushChildren(stack, row.index, row.depth + 1);
  }

  return { rows, visible };
}

/** 한 노드의 조상들을 모두 펼친 새 집합. 검색 결과로 이동할 때 쓴다. */
export function expandTo(
  nodes: readonly FsNode[],
  index: number,
  expanded: ReadonlySet<number>,
): Set<number> {
  const next = new Set(expanded);
  let cursor = nodes[index]?.parent ?? -1;
  while (cursor > 0) {
    next.add(cursor);
    cursor = nodes[cursor]!.parent;
  }
  return next;
}
