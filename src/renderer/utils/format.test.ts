import { describe, expect, it } from 'vitest';
import {
  formatExactDate,
  formatPercent,
  formatRelativeTime,
  formatSize,
  toPercent,
} from './format';

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

describe('formatSize (FR-017)', () => {
  it('바이트 단위', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
  });

  it('단위를 올려서 표기한다', () => {
    expect(formatSize(KB)).toBe('1.0 KB');
    expect(formatSize(5 * MB)).toBe('5.0 MB');
    expect(formatSize(2 * GB)).toBe('2.0 GB');
  });

  it('10 이상은 정수로 줄여 한눈에 비교되게 한다', () => {
    expect(formatSize(42.13 * GB)).toBe('42 GB');
    expect(formatSize(9.94 * GB)).toBe('9.9 GB');
  });

  it('잘못된 값은 표시하지 않는다', () => {
    expect(formatSize(-1)).toBe('—');
    expect(formatSize(Number.NaN)).toBe('—');
  });
});

describe('formatRelativeTime (FR-020)', () => {
  const now = new Date('2026-08-18T12:00:00').getTime();
  const ago = (ms: number): string => formatRelativeTime(now - ms, now);
  const DAY = 86_400_000;

  it('최근 시각', () => {
    expect(ago(30 * 60_000)).toBe('방금');
    expect(ago(5 * 3_600_000)).toBe('오늘');
    expect(ago(1.2 * DAY)).toBe('어제');
  });

  it('일·개월·년 단위로 올라간다', () => {
    expect(ago(5 * DAY)).toBe('5일 전');
    expect(ago(70 * DAY)).toBe('2개월 전');
    expect(ago(400 * DAY)).toBe('1년 전');
    expect(ago(800 * DAY)).toBe('2년 전');
  });

  it('알 수 없는 값은 표시하지 않는다', () => {
    expect(formatRelativeTime(0, now)).toBe('—');
    expect(formatRelativeTime(Number.NaN, now)).toBe('—');
  });
});

describe('formatExactDate', () => {
  it('정확한 날짜와 시각을 보여준다', () => {
    const t = new Date('2024-03-07T09:05:00').getTime();
    expect(formatExactDate(t)).toBe('2024-03-07 09:05');
  });
});

describe('비율 (FR-014)', () => {
  it('백분율을 계산한다', () => {
    expect(toPercent(50, 200)).toBe(25);
    expect(toPercent(200, 200)).toBe(100);
  });

  it('0 나눗셈에서 터지지 않는다', () => {
    expect(toPercent(10, 0)).toBe(0);
    expect(formatPercent(10, 0)).toBe('0%');
  });

  it('아주 작은 비율이 0%로 사라지지 않는다', () => {
    expect(formatPercent(1, 1_000_000)).toBe('<0.1%');
  });

  it('범위를 벗어난 값을 잘라낸다', () => {
    expect(toPercent(300, 200)).toBe(100);
    expect(toPercent(-5, 200)).toBe(0);
  });
});
