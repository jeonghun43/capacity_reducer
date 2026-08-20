import type { FsNode } from '@shared/types';

/**
 * 정렬 (T040, FR-012).
 *
 * 기본은 크기 내림차순이다. 사용자의 작업이 "큰 것부터 보고 판단"이므로
 * 다른 기본값은 의미가 없다. 펼친 하위도 같은 기준을 따른다 (FR-015).
 */

export type SortKey = 'size' | 'name' | 'modified';
export type SortDirection = 'asc' | 'desc';

export type SortConfig = {
  readonly key: SortKey;
  readonly direction: SortDirection;
};

export const DEFAULT_SORT: SortConfig = { key: 'size', direction: 'desc' };

/** 같은 값일 때 순서가 흔들리지 않도록 이름으로 마무리한다 */
function compareNames(a: FsNode, b: FsNode): number {
  return a.name.localeCompare(b.name, 'ko');
}

export function makeComparator(config: SortConfig): (a: FsNode, b: FsNode) => number {
  const sign = config.direction === 'desc' ? -1 : 1;

  switch (config.key) {
    case 'size':
      return (a, b) => {
        const diff = a.size - b.size;
        return diff !== 0 ? sign * diff : compareNames(a, b);
      };
    case 'modified':
      return (a, b) => {
        const diff = a.mtimeMs - b.mtimeMs;
        return diff !== 0 ? sign * diff : compareNames(a, b);
      };
    case 'name':
      return (a, b) => sign * compareNames(a, b);
  }
}

/** 열 머리글을 눌렀을 때의 다음 정렬 상태 */
export function nextSort(current: SortConfig, key: SortKey): SortConfig {
  if (current.key !== key) {
    // 크기와 날짜는 큰 것/최근 것부터가 자연스럽고, 이름은 가나다순이 자연스럽다
    return { key, direction: key === 'name' ? 'asc' : 'desc' };
  }
  return { key, direction: current.direction === 'desc' ? 'asc' : 'desc' };
}
