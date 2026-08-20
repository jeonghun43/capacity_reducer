import { useEffect, useRef } from 'react';
import type { FsNode } from '@shared/types';
import { ko } from '../i18n/ko';
import { isDeletionBlocked } from './NodeTree';

/**
 * 우클릭 메뉴 (T050, FR-002c, FR-039).
 *
 * "여기만 다시 검사"가 여기 있는 이유는, 이것이 사용자가 임의 폴더를
 * 검사 대상으로 삼는 네 번째 경로이기 때문이다 (FR-002).
 */
export type ContextMenuProps = {
  readonly node: FsNode;
  readonly x: number;
  readonly y: number;
  readonly onDelete: () => void;
  readonly onReveal: () => void;
  readonly onRescan: () => void;
  readonly onClose: () => void;
};

export function NodeContextMenu({
  node,
  x,
  y,
  onDelete,
  onReveal,
  onRescan,
  onClose,
}: ContextMenuProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dismiss = (): void => onClose();
    // 다음 틱부터 듣는다 — 메뉴를 연 그 클릭이 곧바로 닫아버리지 않게
    const timer = setTimeout(() => {
      window.addEventListener('click', dismiss);
      window.addEventListener('resize', dismiss);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('click', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [onClose]);

  const blocked = isDeletionBlocked(node);

  return (
    <div
      ref={ref}
      className="ctxmenu"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" onClick={onRescan}>
        {ko.actions.rescanHere}
      </button>
      <button type="button" onClick={onReveal}>
        {ko.actions.reveal}
      </button>
      <hr />
      <button
        type="button"
        className="ctxmenu__danger"
        onClick={onDelete}
        disabled={blocked}
        title={blocked ? ko.del.blocked : undefined}
      >
        {ko.actions.delete}
      </button>
    </div>
  );
}
