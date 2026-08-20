import { useEffect, useRef } from 'react';
import type { DeleteResult, FsNode } from '@shared/types';
import { ko } from '../i18n/ko';
import { formatCount, formatSize } from '../utils/format';
import { countItems } from '../tree/count';

/**
 * 삭제 확인 대화상자 (T047, FR-028).
 *
 * 되돌릴 수 있다는 사실을 분명히 밝힌다. 사용자가 12GB 폴더를 지울 때
 * 망설이는 이유는 대부분 "잘못 지우면 어쩌지"이고, 휴지통을 거친다는 것을
 * 알면 결정이 쉬워진다.
 *
 * 기본 포커스는 취소에 둔다 — Enter 를 잘못 눌러 지워지는 일이 없어야 한다.
 */
export function DeleteDialog({
  node,
  nodes,
  path,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly node: FsNode;
  readonly nodes: readonly FsNode[];
  readonly path: string;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const items = countItems(nodes, node);

  return (
    <div className="overlay" onClick={onCancel}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
        }}
      >
        <h2 className="dialog__title">{ko.del.title}</h2>

        <p className="dialog__body">{ko.del.confirm(node.name, formatSize(node.size), items)}</p>
        <p className="dialog__path" title={path}>
          {path}
        </p>
        <p className="dialog__note">{ko.del.recoverable}</p>

        <div className="dialog__actions">
          <button type="button" ref={cancelRef} onClick={onCancel} disabled={busy}>
            {ko.del.cancel}
          </button>
          <button type="button" className="btn--danger" onClick={onConfirm} disabled={busy}>
            {busy ? '옮기는 중…' : ko.del.ok}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 삭제 결과 알림 (T049, FR-032, FR-033) */
export function DeleteResultNote({
  result,
  onDismiss,
}: {
  readonly result: DeleteResult;
  readonly onDismiss: () => void;
}): React.JSX.Element {
  const failed = result.failures.length;

  return (
    <div className={`toast${result.ok ? '' : ' toast--error'}`} role="status">
      <span>
        {result.ok
          ? `${formatSize(result.freedBytes)}를 휴지통으로 옮겼습니다.`
          : ko.del.partialFailure(result.ok ? 1 : 0, failed)}
      </span>
      {result.failures.map((failure) => (
        <span key={failure.path} className="toast__reason">
          {failure.reason}
        </span>
      ))}
      <button type="button" className="toast__close" onClick={onDismiss} aria-label="닫기">
        ✕
      </button>
    </div>
  );
}

/** 삭제할 수 없는 항목을 눌렀을 때 (FR-029) */
export function BlockedNote({
  reason,
  onDismiss,
}: {
  readonly reason: string;
  readonly onDismiss: () => void;
}): React.JSX.Element {
  return (
    <div className="toast toast--error" role="status">
      <span>{ko.del.blocked}</span>
      <span className="toast__reason">{reason}</span>
      <button type="button" className="toast__close" onClick={onDismiss} aria-label="닫기">
        ✕
      </button>
    </div>
  );
}

export { formatCount };
