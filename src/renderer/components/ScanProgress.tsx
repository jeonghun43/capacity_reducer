import type { ScanProgress as Progress } from '@shared/types';
import { ko } from '../i18n/ko';
import { formatCount, formatSize } from '../utils/format';

/**
 * 진행률 화면 (T036, FR-006, FR-007).
 *
 * C 드라이브 전체는 실측 4분 37초가 걸린다. 그 사이 아무 표시가 없으면
 * 사용자는 앱이 멈춘 줄 안다. 현재 위치가 계속 바뀌는 것이 "살아 있다"는
 * 가장 확실한 신호다.
 *
 * 전체 대비 몇 %인지는 보여주지 않는다. 다 훑기 전에는 전체 크기를 알 수 없어서
 * 그럴듯한 백분율은 지어낸 숫자가 된다.
 */
export function ScanProgress({
  progress,
  onCancel,
}: {
  readonly progress: Progress | null;
  readonly onCancel: () => void;
}): React.JSX.Element {
  return (
    <div className="progress">
      <div className="progress__spinner" aria-hidden />
      <h2 className="progress__title">{ko.scan.scanning}</h2>

      <dl className="progress__stats">
        <div>
          <dt>{ko.scan.bytesFound}</dt>
          <dd>{formatSize(progress?.bytesFound ?? 0)}</dd>
        </div>
        <div>
          <dt>{ko.scan.itemsSeen}</dt>
          <dd>{formatCount(progress?.itemsSeen ?? 0)}</dd>
        </div>
      </dl>

      <p className="progress__path" title={progress?.currentPath ?? ''}>
        {progress?.currentPath ?? ''}
      </p>

      <button type="button" className="btn--danger" onClick={onCancel}>
        {ko.scan.cancel}
      </button>
    </div>
  );
}

/** 검사 완료 후 확인하지 못한 위치 요약 (FR-009) */
export function SkippedNote({ count }: { readonly count: number }): React.JSX.Element | null {
  if (count === 0) return null;
  return (
    <span className="skipped" title={ko.scan.skippedHint}>
      {ko.scan.skippedSummary(count)}
    </span>
  );
}
