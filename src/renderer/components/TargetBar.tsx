import { useState } from 'react';
import type { RecentEntry, ScanTarget } from '@shared/types';
import { ko } from '../i18n/ko';
import { formatRelativeTime, formatSize } from '../utils/format';

/**
 * 검사 대상 표시줄 (T035, FR-002, FR-035, FR-037).
 *
 * 대상을 고르는 네 가지 길을 모두 여기 둔다 — 폴더 선택 대화상자,
 * 경로 붙여넣기, 최근 목록, 그리고 트리 우클릭(NodeContextMenu 에 있다).
 */

export type TargetBarProps = {
  readonly target: ScanTarget | null;
  readonly scannedAt: number | null;
  readonly recent: readonly RecentEntry[];
  readonly scanning: boolean;
  readonly freedThisSession: number;
  readonly onPick: () => void;
  readonly onOpenPath: (path: string) => void;
  readonly onRescan: () => void;
  readonly onCancel: () => void;
};

export function TargetBar({
  target,
  scannedAt,
  recent,
  scanning,
  freedThisSession,
  onPick,
  onOpenPath,
  onRescan,
  onCancel,
}: TargetBarProps): React.JSX.Element {
  const [pathInput, setPathInput] = useState('');
  const [showInput, setShowInput] = useState(false);
  const [showRecent, setShowRecent] = useState(false);

  const submitPath = (): void => {
    const value = pathInput.trim();
    if (value.length === 0) return;
    onOpenPath(value);
    setPathInput('');
    setShowInput(false);
  };

  return (
    <div className="targetbar">
      <div className="targetbar__main">
        <span className="targetbar__label">{ko.target.label}</span>
        <span className="targetbar__path" title={target?.rootPath ?? ''}>
          {target?.rootPath ?? '—'}
        </span>
        <span className="targetbar__when">
          {scannedAt === null
            ? ko.target.neverScanned
            : ko.target.scannedAt(formatRelativeTime(scannedAt))}
        </span>
      </div>

      <div className="targetbar__actions">
        <button type="button" onClick={onPick} disabled={scanning}>
          {ko.target.pickFolder}
        </button>
        <button type="button" onClick={() => setShowInput((v) => !v)} disabled={scanning}>
          {ko.target.pastePath}
        </button>
        <div className="dropdown">
          <button
            type="button"
            onClick={() => setShowRecent((v) => !v)}
            disabled={scanning || recent.length === 0}
          >
            {ko.target.recent} ▾
          </button>
          {showRecent && recent.length > 0 && (
            <ul className="dropdown__menu">
              {recent.map((entry) => (
                <li key={entry.rootPath}>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPath(entry.rootPath);
                      setShowRecent(false);
                    }}
                    title={entry.rootPath}
                  >
                    <span className="dropdown__name">{entry.label}</span>
                    <span className="dropdown__meta">
                      {formatSize(entry.totalSize)} · {formatRelativeTime(entry.scannedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {scanning ? (
          <button type="button" className="btn--danger" onClick={onCancel}>
            {ko.scan.cancel}
          </button>
        ) : (
          <button type="button" className="btn--primary" onClick={onRescan} disabled={!target}>
            {scannedAt === null ? ko.scan.start : ko.target.rescan}
          </button>
        )}

        {freedThisSession > 0 && (
          <span className="targetbar__freed">
            {ko.del.freedThisSession(formatSize(freedThisSession))}
          </span>
        )}
      </div>

      {showInput && (
        <div className="targetbar__input">
          <input
            type="text"
            value={pathInput}
            placeholder="C:\Users\... 경로를 붙여넣으세요"
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitPath();
              if (e.key === 'Escape') setShowInput(false);
            }}
            autoFocus
          />
          <button type="button" onClick={submitPath}>
            열기
          </button>
        </div>
      )}
    </div>
  );
}
