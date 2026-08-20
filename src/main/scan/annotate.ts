import { join } from 'node:path';
import { NodeFlag, hasFlag, type FsNode, type SafetyVerdict } from '@shared/types';
import { createMatcher, loadRuleSet } from '../rules/matcher';

/**
 * 순회 결과에 안전 등급을 입힌다 (T026, FR-023).
 *
 * 순회와 분리한 이유: 규칙은 사용자가 바꿀 수 있고(FR-025), 규칙만 바뀌었을 때
 * 디스크를 다시 훑을 이유가 없다. 캐시에서 불러온 결과에도 그대로 적용된다.
 */

export type AnnotateOptions = {
  readonly rootPath: string;
  readonly matcher?: (path: string) => SafetyVerdict;
};

/**
 * 각 노드의 절대 경로를 복원하며 등급 플래그를 설정한다.
 *
 * 경로를 노드마다 저장하지 않는 이유는 메모리다 (plan §6.1). 대신 부모를 따라
 * 올라가며 조립하는데, 그러면 O(깊이)가 노드마다 붙는다. 여기서는 위에서
 * 아래로 내려가며 부모의 완성된 경로를 물려받아 O(1)로 만든다.
 */
export function annotateSafety(nodes: FsNode[], options: AnnotateOptions): void {
  if (nodes.length === 0) return;

  const match = options.matcher ?? createMatcher(loadRuleSet());

  // 인덱스별 절대 경로. 순회가 끝나면 버린다.
  const paths = new Array<string>(nodes.length);
  paths[0] = options.rootPath;

  // 부모가 자식보다 항상 먼저 배열에 들어가므로(순회가 위에서 아래로 진행),
  // 인덱스 오름차순 한 번이면 모든 부모 경로가 이미 준비되어 있다.
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const path = paths[i] ?? (node.parent === -1 ? options.rootPath : join(paths[node.parent]!, node.name));
    paths[i] = path;

    for (let ci = node.firstChild; ci !== -1; ci = nodes[ci]!.nextSibling) {
      paths[ci] = join(path, nodes[ci]!.name);
    }

    const verdict = match(path);
    if (verdict.grade === 'protected') {
      node.flags |= NodeFlag.Protected;
    } else if (verdict.grade === 'reclaimable') {
      node.flags |= NodeFlag.Reclaimable;
    }
  }
}

/**
 * 노드 인덱스로부터 절대 경로를 복원한다.
 *
 * 개별 조회용이다. 전체를 훑을 때는 annotateSafety 처럼 위에서 아래로
 * 물려받는 편이 훨씬 싸다.
 */
export function pathOf(nodes: FsNode[], index: number, rootPath: string): string {
  const segments: string[] = [];
  let cursor = index;
  while (cursor !== -1 && nodes[cursor]!.parent !== -1) {
    segments.push(nodes[cursor]!.name);
    cursor = nodes[cursor]!.parent;
  }
  segments.reverse();
  return segments.length === 0 ? rootPath : join(rootPath, ...segments);
}

/** 삭제 버튼을 비활성화해야 하는가 (FR-029). 실제 차단은 main 의 관문이 한다. */
export function isDeletionBlocked(node: FsNode): boolean {
  return hasFlag(node.flags, NodeFlag.Protected) || hasFlag(node.flags, NodeFlag.Link);
}
