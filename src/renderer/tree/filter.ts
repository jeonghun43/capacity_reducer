import { NodeFlag, hasFlag, type FsNode } from '@shared/types';

/**
 * 필터 (T043, FR-021, FR-026, FR-040).
 *
 * 필터는 **화면 투영 단계에서만** 적용한다. 원본 노드 배열은 절대 건드리지 않는다.
 * 그래야 필터를 껐을 때 되돌릴 게 없고, 삭제 후 크기 재계산이 필터 상태와
 * 무관하게 정확히 동작한다.
 */

export type AgeFilter = 'all' | '6m' | '1y' | '2y';
export type SafetyFilter = 'all' | 'reclaimable' | 'caution' | 'protected';

export type FilterConfig = {
  readonly age: AgeFilter;
  readonly safety: SafetyFilter;
  readonly query: string;
};

export const NO_FILTER: FilterConfig = { age: 'all', safety: 'all', query: '' };

export function isFiltering(config: FilterConfig): boolean {
  return config.age !== 'all' || config.safety !== 'all' || config.query.trim().length > 0;
}

const DAY = 86_400_000;
const AGE_THRESHOLD: Record<Exclude<AgeFilter, 'all'>, number> = {
  '6m': 182 * DAY,
  '1y': 365 * DAY,
  '2y': 730 * DAY,
};

function matchesSafety(node: FsNode, filter: SafetyFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'reclaimable':
      return hasFlag(node.flags, NodeFlag.Reclaimable);
    case 'protected':
      return hasFlag(node.flags, NodeFlag.Protected);
    case 'caution':
      return (
        !hasFlag(node.flags, NodeFlag.Reclaimable) && !hasFlag(node.flags, NodeFlag.Protected)
      );
  }
}

/** 노드 자신이 조건에 맞는가 */
function matchesSelf(node: FsNode, config: FilterConfig, now: number): boolean {
  if (config.age !== 'all' && now - node.mtimeMs < AGE_THRESHOLD[config.age]) return false;
  if (!matchesSafety(node, config.safety)) return false;

  const query = config.query.trim().toLowerCase();
  if (query.length > 0 && !node.name.toLowerCase().includes(query)) return false;

  return true;
}

/**
 * 각 노드가 화면에 남아야 하는지 계산한다.
 *
 * 자신이 조건에 맞거나, **하위에 맞는 것이 하나라도 있으면** 남는다.
 * 그러지 않으면 조건에 맞는 깊은 항목에 도달할 길이 사라진다.
 *
 * 부모는 항상 자식보다 배열에서 앞에 있다(순회가 부모를 먼저 넣는다).
 * 그래서 뒤에서 앞으로 한 번만 훑으면 자식이 항상 먼저 계산된다 — O(n).
 */
export function computeVisibility(
  nodes: readonly FsNode[],
  config: FilterConfig,
  now: number = Date.now(),
): Uint8Array {
  const visible = new Uint8Array(nodes.length);
  if (!isFiltering(config)) {
    visible.fill(1);
    return visible;
  }

  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!;
    let ok = matchesSelf(node, config, now);

    if (!ok) {
      // 자식 중 하나라도 살아남았으면 경로 유지를 위해 자신도 남는다
      for (let ci = node.firstChild; ci !== -1; ci = nodes[ci]!.nextSibling) {
        if (visible[ci] === 1) {
          ok = true;
          break;
        }
      }
    }

    visible[i] = ok ? 1 : 0;
  }

  // 루트는 항상 남는다 — 트리의 기준점이 사라지면 안 된다
  if (nodes.length > 0) visible[0] = 1;
  return visible;
}

/**
 * 조건에 **직접** 맞는 노드인지. 필터가 걸렸을 때 강조 표시에 쓴다.
 * 경로 유지를 위해 남은 부모와 실제 검색 결과를 구분해준다.
 */
export function isDirectMatch(
  node: FsNode,
  config: FilterConfig,
  now: number = Date.now(),
): boolean {
  return isFiltering(config) && matchesSelf(node, config, now);
}
