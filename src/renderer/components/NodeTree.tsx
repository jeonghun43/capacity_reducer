import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { ko } from '../i18n/ko';
import { isDirectMatch, isFiltering, type FilterConfig } from '../tree/filter';
import { maxSiblingSize } from '../tree/mutate';
import { project } from '../tree/projection';
import { nextSort, type SortConfig, type SortKey } from '../tree/sort';
import { NodeRow, OtherFilesRow } from './NodeRow';

/**
 * 가상 스크롤 트리 (T038, FR-015, FR-016).
 *
 * 전체가 25만 노드여도 화면에 그리는 것은 보이는 30~40 줄뿐이다.
 * 투영(project)이 펼쳐진 노드만 행으로 만들고, 가상화가 그중 보이는 구간만 그린다.
 */

export type NodeTreeProps = {
  readonly nodes: FsNode[];
  readonly expanded: Set<number>;
  readonly sort: SortConfig;
  readonly filter: FilterConfig;
  readonly selected: number | null;
  readonly onExpandedChange: (next: Set<number>) => void;
  readonly onSortChange: (next: SortConfig) => void;
  readonly onSelect: (index: number) => void;
  readonly onContextMenu: (index: number, x: number, y: number) => void;
};

const ROW_HEIGHT = 30;

export function NodeTree({
  nodes,
  expanded,
  sort,
  filter,
  selected,
  onExpandedChange,
  onSortChange,
  onSelect,
  onContextMenu,
}: NodeTreeProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);

  // 노드·펼침·정렬·필터 중 하나라도 바뀔 때만 다시 투영한다.
  // 스크롤할 때마다 25만 노드를 훑으면 안 된다.
  const { rows } = useMemo(
    () => project({ nodes, expanded, sort, filter }),
    [nodes, expanded, sort, filter],
  );

  /** 형제 최댓값 캐시 — 행마다 형제 목록을 훑으면 O(n²) 가 된다 */
  const siblingMaxCache = useMemo(() => new Map<number, number>(), [nodes, filter]);
  const siblingMaxOf = (parentIndex: number): number => {
    const cached = siblingMaxCache.get(parentIndex);
    if (cached !== undefined) return cached;
    const value = maxSiblingSize(nodes, parentIndex);
    siblingMaxCache.set(parentIndex, value);
    return value;
  };

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  const rootSize = nodes[0]?.size ?? 0;
  const filtering = isFiltering(filter);

  const toggle = (index: number): void => {
    const next = new Set(expanded);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    onExpandedChange(next);
  };

  const header = (key: SortKey, label: string, className: string): React.JSX.Element => (
    <button
      type="button"
      className={`head__cell ${className}${sort.key === key ? ' head__cell--active' : ''}`}
      onClick={() => onSortChange(nextSort(sort, key))}
    >
      {label}
      {sort.key === key && <span className="head__arrow">{sort.direction === 'desc' ? '▾' : '▴'}</span>}
    </button>
  );

  return (
    <div className="tree">
      <div className="tree__head">
        {header('name', ko.columns.name, 'head__cell--name')}
        {header('size', ko.columns.size, 'head__cell--size')}
        <span className="head__cell head__cell--ratio">{ko.columns.ratio}</span>
        {header('modified', ko.columns.modified, 'head__cell--modified')}
      </div>

      <div className="tree__body" ref={scrollRef}>
        {rows.length === 0 ? (
          <p className="tree__empty">{ko.tree.empty}</p>
        ) : (
          <div className="tree__canvas" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]!;
              const style: React.CSSProperties = {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: item.size,
                transform: `translateY(${item.start}px)`,
              };

              if (row.kind === 'other') {
                return (
                  <div key={item.key} style={style}>
                    <OtherFilesRow node={nodes[row.parentIndex]!} depth={row.depth} />
                  </div>
                );
              }

              const node = nodes[row.index]!;
              return (
                <div key={item.key} style={style}>
                  <NodeRow
                    node={node}
                    depth={row.depth}
                    expanded={expanded.has(row.index)}
                    hasChildren={node.firstChild !== -1 || node.otherFilesCount > 0}
                    siblingMax={siblingMaxOf(node.parent)}
                    rootSize={rootSize}
                    selected={selected === row.index}
                    highlighted={filtering && isDirectMatch(node, filter)}
                    onToggle={() => toggle(row.index)}
                    onSelect={() => onSelect(row.index)}
                    onContextMenu={(x, y) => onContextMenu(row.index, x, y)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** 삭제 버튼을 비활성화해야 하는가 (FR-029). 실제 차단은 main 의 관문이 한다. */
export function isDeletionBlocked(node: FsNode): boolean {
  return hasFlag(node.flags, NodeFlag.Protected) || hasFlag(node.flags, NodeFlag.Link);
}
