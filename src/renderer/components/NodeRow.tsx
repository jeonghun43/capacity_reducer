import { memo } from 'react';
import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { ko } from '../i18n/ko';
import { formatCount, formatExactDate, formatRelativeTime, formatSize, toPercent } from '../utils/format';
import { NodeMarks, SafetyBadge } from './SafetyBadge';

/**
 * 트리 한 줄 (T039, T042).
 *
 * 사용자의 Alt+Enter 루프를 한 줄로 압축한 것이 이 컴포넌트다.
 * 크기(FR-017) · 비율(FR-014) · 마지막 수정(FR-018) · 안전 태그(FR-023)가
 * 한눈에 들어와야 판단이 끝난다.
 */

export type NodeRowProps = {
  readonly node: FsNode;
  readonly depth: number;
  readonly expanded: boolean;
  readonly hasChildren: boolean;
  /** 형제 중 최댓값. 비율 막대의 기준 (FR-014) */
  readonly siblingMax: number;
  /** 검사 루트 대비 백분율 계산용 */
  readonly rootSize: number;
  readonly selected: boolean;
  readonly highlighted: boolean;
  readonly onToggle: () => void;
  readonly onSelect: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
};

const INDENT_PX = 16;

function NodeRowImpl({
  node,
  depth,
  expanded,
  hasChildren,
  siblingMax,
  rootSize,
  selected,
  highlighted,
  onToggle,
  onSelect,
  onContextMenu,
}: NodeRowProps): React.JSX.Element {
  const isDir = hasFlag(node.flags, NodeFlag.Directory);
  const ratio = toPercent(node.size, siblingMax);
  const ofRoot = toPercent(node.size, rootSize);

  return (
    <div
      className={`row${selected ? ' row--selected' : ''}${highlighted ? ' row--match' : ''}`}
      onClick={onSelect}
      onDoubleClick={hasChildren ? onToggle : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect();
        onContextMenu(e.clientX, e.clientY);
      }}
    >
      <div className="row__name" style={{ paddingLeft: depth * INDENT_PX }}>
        <button
          type="button"
          className={`row__caret${hasChildren ? '' : ' row__caret--leaf'}`}
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) onToggle();
          }}
          tabIndex={hasChildren ? 0 : -1}
          aria-label={expanded ? '접기' : '펼치기'}
        >
          {hasChildren ? (expanded ? '▾' : '▸') : ''}
        </button>
        <span className="row__icon">{isDir ? '📁' : '📄'}</span>
        <span className="row__label" title={node.name}>
          {node.name}
        </span>
        <SafetyBadge node={node} />
        <NodeMarks node={node} />
      </div>

      <div className="row__size">{formatSize(node.size)}</div>

      <div className="row__ratio" title={`검사 대상 전체의 ${ofRoot.toFixed(1)}%`}>
        <div className="bar">
          <div className="bar__fill" style={{ width: `${ratio}%` }} />
        </div>
      </div>

      {/* FR-022: 컬럼 이름은 "마지막 수정"이다. 접근 시각은 신뢰할 수 없다. */}
      <div className="row__modified" title={formatExactDate(node.mtimeMs)}>
        {formatRelativeTime(node.mtimeMs)}
      </div>
    </div>
  );
}

/**
 * 스크롤 중 재렌더를 줄인다.
 *
 * 가상 스크롤이라 화면에 있는 행만 그리지만, 스크롤할 때마다 수십 개가
 * 다시 그려진다. 노드 객체는 삭제 시에만 새로 만들어지므로(mutate.ts)
 * 참조 비교로 충분하다.
 */
export const NodeRow = memo(NodeRowImpl);

/** 축약된 소용량 파일 묶음 줄 (T042, plan 6.1절) */
export const OtherFilesRow = memo(function OtherFilesRow({
  node,
  depth,
}: {
  readonly node: FsNode;
  readonly depth: number;
}): React.JSX.Element {
  return (
    <div className="row row--other">
      <div className="row__name" style={{ paddingLeft: depth * INDENT_PX + 24 }}>
        <span className="row__label row__label--muted">
          {ko.tree.otherFiles(node.otherFilesCount, formatSize(node.otherFilesSize))}
        </span>
      </div>
      <div className="row__size row__size--muted">{formatSize(node.otherFilesSize)}</div>
      <div className="row__ratio" />
      <div className="row__modified row__modified--muted">
        {formatCount(node.otherFilesCount)}개
      </div>
    </div>
  );
});
