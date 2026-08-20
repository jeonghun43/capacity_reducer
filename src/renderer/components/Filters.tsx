import { ko } from '../i18n/ko';
import { isFiltering, NO_FILTER, type AgeFilter, type FilterConfig, type SafetyFilter } from '../tree/filter';

/**
 * 필터 (T043, FR-021, FR-026, FR-040).
 *
 * 기간 필터가 이 앱의 핵심 도구다. "1년 이상 수정 없음"을 켜면 사용자가
 * 실제로 찾고 있던 것 — 크면서 오래 방치된 폴더 — 만 남는다.
 */

const AGE_OPTIONS: ReadonlyArray<{ value: AgeFilter; label: string }> = [
  { value: 'all', label: ko.filters.all },
  { value: '6m', label: ko.filters.unmodified6m },
  { value: '1y', label: ko.filters.unmodified1y },
  { value: '2y', label: ko.filters.unmodified2y },
];

const SAFETY_OPTIONS: ReadonlyArray<{ value: SafetyFilter; label: string }> = [
  { value: 'all', label: ko.filters.all },
  { value: 'reclaimable', label: ko.safety.reclaimable },
  { value: 'caution', label: ko.safety.caution },
  { value: 'protected', label: ko.safety.protected },
];

export function Filters({
  filter,
  onChange,
}: {
  readonly filter: FilterConfig;
  readonly onChange: (next: FilterConfig) => void;
}): React.JSX.Element {
  return (
    <div className="filters">
      <input
        type="search"
        className="filters__search"
        value={filter.query}
        placeholder={ko.filters.search}
        onChange={(e) => onChange({ ...filter, query: e.target.value })}
      />

      <label className="filters__field">
        <span>{ko.columns.modified}</span>
        <select
          value={filter.age}
          onChange={(e) => onChange({ ...filter, age: e.target.value as AgeFilter })}
        >
          {AGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="filters__field">
        <span>{ko.columns.tag}</span>
        <select
          value={filter.safety}
          onChange={(e) => onChange({ ...filter, safety: e.target.value as SafetyFilter })}
        >
          {SAFETY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      {isFiltering(filter) && (
        <button type="button" className="filters__clear" onClick={() => onChange(NO_FILTER)}>
          {ko.filters.clear}
        </button>
      )}
    </div>
  );
}
