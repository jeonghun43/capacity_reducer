import type { FsNode } from '@shared/types';
import { comparableKey, isAncestorOf, normalizePath } from '../utils/path';

/**
 * 경로로 노드를 찾는다.
 *
 * 노드에 경로를 저장하지 않기 때문에 필요하다 (plan 6.1절 — 25만 노드에
 * 경로 문자열을 붙이면 메모리가 배로 든다). 대신 루트에서부터 이름을 따라
 * 내려간다. 깊이만큼만 훑으므로 실용적으로 충분히 빠르다.
 */

const SEP = '\\';

/** 못 찾으면 -1 */
export function findIndexByPath(
  nodes: readonly FsNode[],
  rootPath: string,
  targetPath: string,
): number {
  if (nodes.length === 0) return -1;

  const root = normalizePath(rootPath);
  const target = normalizePath(targetPath);

  if (comparableKey(root) === comparableKey(target)) return 0;
  if (!isAncestorOf(root, target)) return -1;

  const segments = target
    .slice(root.length)
    .split(SEP)
    .filter((s) => s.length > 0);

  let cursor = 0;
  for (const segment of segments) {
    const wanted = segment.toLowerCase();
    let found = -1;

    for (let i = nodes[cursor]!.firstChild; i !== -1; i = nodes[i]!.nextSibling) {
      if (nodes[i]!.name.toLowerCase() === wanted) {
        found = i;
        break;
      }
    }

    // 축약된 소용량 파일은 개별 노드가 없다. 찾지 못하는 것이 정상이다.
    if (found === -1) return -1;
    cursor = found;
  }

  return cursor;
}
