import { type FsNode } from '@shared/types';

/**
 * 평면 노드 배열 합치기 (plan §5.5, §9.3).
 *
 * 워커가 서브트리를 따로 순회해 돌려주면 각자 0 부터 시작하는 인덱스를 갖는다.
 * 이를 master 배열에 붙이려면 모든 인덱스를 offset 만큼 밀어야 한다.
 * 인덱스 산술은 조용히 틀리기 쉬워서 별도 모듈로 떼어 테스트한다.
 *
 * 부분 재검사(FR-038)도 같은 연산을 쓴다.
 */

/**
 * `sub`(자체적으로 0 번이 루트인 평면 배열)를 `master[parentIndex]` 의 자식으로 붙인다.
 *
 * @returns master 에서의 서브트리 루트 인덱스
 */
export function attachSubtree(master: FsNode[], parentIndex: number, sub: FsNode[]): number {
  if (sub.length === 0) return -1;

  const offset = master.length;
  const shift = (i: number): number => (i === -1 ? -1 : i + offset);

  for (let i = 0; i < sub.length; i++) {
    const node = sub[i]!;
    master.push({
      ...node,
      // 서브트리 루트만 부모가 바뀐다. 나머지는 그대로 밀린다.
      parent: node.parent === -1 ? parentIndex : shift(node.parent),
      firstChild: shift(node.firstChild),
      nextSibling: shift(node.nextSibling),
    });
  }

  const subRoot = offset;
  // 서브트리 루트는 새 형제 목록에 들어가므로 원래의 nextSibling 을 끊는다
  master[subRoot]!.nextSibling = -1;
  appendChild(master, parentIndex, subRoot);

  return subRoot;
}

/** 부모의 자식 목록 끝에 붙인다 */
export function appendChild(nodes: FsNode[], parentIndex: number, childIndex: number): void {
  const parent = nodes[parentIndex]!;
  if (parent.firstChild === -1) {
    parent.firstChild = childIndex;
    return;
  }
  let cursor = parent.firstChild;
  while (nodes[cursor]!.nextSibling !== -1) cursor = nodes[cursor]!.nextSibling;
  nodes[cursor]!.nextSibling = childIndex;
}

/** 부모의 자식 목록에서 떼어낸다. 노드 자체는 배열에 남는다(고아). */
export function detachChild(nodes: FsNode[], childIndex: number): void {
  const child = nodes[childIndex]!;
  if (child.parent === -1) return;

  const parent = nodes[child.parent]!;
  if (parent.firstChild === childIndex) {
    parent.firstChild = child.nextSibling;
  } else {
    let cursor = parent.firstChild;
    while (cursor !== -1 && nodes[cursor]!.nextSibling !== childIndex) {
      cursor = nodes[cursor]!.nextSibling;
    }
    if (cursor !== -1) nodes[cursor]!.nextSibling = child.nextSibling;
  }
  child.nextSibling = -1;
}

/**
 * 한 노드에서 위로 올라가며 크기 차이를 반영한다.
 *
 * 전체 재계산 대신 조상 경로만 따라가므로 O(깊이) 다 (plan §8.3).
 * 삭제(FR-031)와 부분 재검사(FR-038) 양쪽이 쓴다.
 */
export function propagateSizeDelta(nodes: FsNode[], fromIndex: number, delta: number): void {
  if (delta === 0) return;
  let cursor = nodes[fromIndex]!.parent;
  while (cursor !== -1) {
    const node = nodes[cursor]!;
    node.size += delta;
    if (node.size < 0) node.size = 0; // 방어: 음수 크기는 표시할 수 없다
    cursor = node.parent;
  }
}

/**
 * 한 노드에서 위로 올라가며 mtime 최댓값을 갱신한다 (FR-019).
 *
 * 값이 커지는 방향으로만 전파한다. 작아지는 경우(하위 삭제)는 형제 전체를
 * 다시 봐야 정확한데, 그 비용을 치를 만한 가치가 없다 — 표시되는 것은
 * "마지막으로 무언가 바뀐 시점"이고 조금 보수적인 편이 안전하다.
 */
export function propagateMtime(nodes: FsNode[], fromIndex: number, mtimeMs: number): void {
  let cursor = nodes[fromIndex]!.parent;
  while (cursor !== -1) {
    const node = nodes[cursor]!;
    if (node.mtimeMs >= mtimeMs) break; // 이미 더 최근이면 위쪽도 마찬가지다
    node.mtimeMs = mtimeMs;
    cursor = node.parent;
  }
}

/** 자식들을 순서대로 (테스트와 렌더러 투영이 쓴다) */
export function childIndices(nodes: FsNode[], nodeIndex: number): number[] {
  const out: number[] = [];
  for (let i = nodes[nodeIndex]!.firstChild; i !== -1; i = nodes[i]!.nextSibling) out.push(i);
  return out;
}
