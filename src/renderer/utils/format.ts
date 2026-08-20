/**
 * 표시용 포맷터 (FR-017, FR-020).
 *
 * 렌더러 전용이지만 DOM 에 의존하지 않는 순수 함수라 단위 테스트가 가능하다.
 */

const KB = 1024;
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const;

/**
 * 사람이 읽는 크기 표기 (FR-017).
 *
 * 사용자의 판단 기준이 "GB 단위로 큰가"이므로, 큰 값일수록 정밀도를 낮춰
 * 한눈에 비교되게 한다. 42.1 GB 와 42.13 GB 를 구분할 이유가 없다.
 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < KB) return `${Math.round(bytes)} B`;

  let value = bytes;
  let unit = 0;
  while (value >= KB && unit < UNITS.length - 1) {
    value /= KB;
    unit += 1;
  }

  // 10 미만이면 소수 첫째 자리까지, 그 이상은 정수로
  const digits = value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/**
 * 상대 시간 표기 (FR-020).
 *
 * 컬럼 이름은 "마지막 수정"이다. 마지막 *사용* 이 아니다 (FR-022) —
 * Windows 10 이후 NTFS 는 접근 시각을 갱신하지 않으므로 그 값은 신뢰할 수 없다.
 */
export function formatRelativeTime(mtimeMs: number, now: number = Date.now()): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return '—';

  const diff = now - mtimeMs;
  if (diff < 0) return '방금';
  if (diff < HOUR) return '방금';
  if (diff < DAY) return '오늘';
  if (diff < 2 * DAY) return '어제';
  if (diff < MONTH) return `${Math.floor(diff / DAY)}일 전`;
  if (diff < YEAR) return `${Math.floor(diff / MONTH)}개월 전`;

  const years = Math.floor(diff / YEAR);
  return `${years}년 전`;
}

/** 마우스를 올렸을 때 보여줄 정확한 날짜 (FR-020) */
export function formatExactDate(mtimeMs: number): string {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0) return '알 수 없음';
  const d = new Date(mtimeMs);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 비율 막대용 백분율 (FR-014). 0 나눗셈과 음수를 방어한다. */
export function toPercent(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, (part / whole) * 100));
}

/** 백분율 표시 문자열. 아주 작은 값이 0%로 보여 사라지지 않게 한다. */
export function formatPercent(part: number, whole: number): string {
  const pct = toPercent(part, whole);
  if (pct === 0) return '0%';
  if (pct < 0.1) return '<0.1%';
  return `${pct.toFixed(pct < 10 ? 1 : 0)}%`;
}

export function formatCount(n: number): string {
  return n.toLocaleString('ko-KR');
}
