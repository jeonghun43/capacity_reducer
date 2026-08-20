import { describe, expect, it } from 'vitest';
import type { RuleSet } from '@shared/types';
import { createMatcher, loadRuleSet } from './matcher';

/** 실제 배포되는 규칙 파일. 규칙 데이터 자체도 검증 대상이다. */
const shipped = loadRuleSet();
const match = createMatcher(shipped);

describe('기본 판정', () => {
  it('아무 규칙에도 걸리지 않으면 주의(caution)다', () => {
    const v = match('C:\\Users\\user\\Documents\\내 사진');
    expect(v.grade).toBe('caution');
    expect(v.ruleId).toBeNull();
  });

  it('모든 판정에는 사용자에게 보여줄 설명이 붙는다 (FR-024)', () => {
    for (const path of [
      'C:\\Windows',
      'C:\\Users\\user\\project\\node_modules',
      'C:\\Users\\user\\Documents',
    ]) {
      expect(match(path).explain.length).toBeGreaterThan(0);
    }
  });
});

describe('보호됨 판정 (FR-029)', () => {
  it.each([
    ['C:\\', '드라이브 루트'],
    ['C:\\Users', '최상위 폴더'],
    ['C:\\Windows', '운영체제 폴더'],
    ['C:\\Windows\\System32', '운영체제 하위'],
    ['C:\\Program Files', '프로그램 폴더'],
    ['C:\\Program Files (x86)\\Steam', '프로그램 하위'],
    ['C:\\Users\\user', '사용자 홈'],
    ['C:\\Users\\user\\AppData\\Roaming\\Microsoft', '프로필 설정'],
  ])('%s 는 보호됨이다 (%s)', (path) => {
    expect(match(path).grade).toBe('protected');
  });
});

describe('재생성 가능 판정 (FR-023)', () => {
  it.each([
    'C:\\Users\\user\\project\\node_modules',
    'C:\\dev\\any\\depth\\node_modules',
    'C:\\Users\\user\\src\\__pycache__',
    'C:\\Users\\user\\proj\\.venv',
    'C:\\Users\\user\\AppData\\Local\\Temp',
    'C:\\Users\\user\\AppData\\Local\\npm-cache',
    'C:\\Users\\user\\AppData\\Local\\pip\\Cache',
    'C:\\Users\\user\\AppData\\Local\\Google\\Cache',
    'C:\\Users\\user\\.nuget\\packages',
    'C:\\Windows\\SoftwareDistribution\\Download',
  ])('%s 는 재생성 가능이다', (path) => {
    expect(match(path).grade).toBe('reclaimable');
  });
});

describe('우선순위 — 더 구체적인 규칙이 이긴다 (plan §7.3)', () => {
  it('C:\\Windows\\Temp 는 C:\\Windows 하위지만 재생성 가능이다', () => {
    // 이게 뒤집히면 사용자는 정리 가능한 최대 용량원 하나를 놓친다
    expect(match('C:\\Windows').grade).toBe('protected');
    expect(match('C:\\Windows\\Temp').grade).toBe('reclaimable');
  });

  it('C:\\Windows\\Temp 의 하위도 재생성 가능을 물려받는다', () => {
    expect(match('C:\\Windows\\Temp\\abc123').grade).toBe('reclaimable');
  });

  it('사용자 홈 하위의 node_modules 는 홈의 보호됨을 이긴다', () => {
    expect(match('C:\\Users\\user').grade).toBe('protected');
    expect(match('C:\\Users\\user\\proj\\node_modules').grade).toBe('reclaimable');
  });

  it('AppData\\Roaming\\Microsoft 는 보호됨이고 AppData\\Local\\Temp 는 재생성 가능이다', () => {
    expect(match('C:\\Users\\user\\AppData\\Roaming\\Microsoft').grade).toBe('protected');
    expect(match('C:\\Users\\user\\AppData\\Local\\Temp').grade).toBe('reclaimable');
  });

  it('WinSxS 는 재생성 가능처럼 보이지만 보호됨이다', () => {
    expect(match('C:\\Windows\\WinSxS').grade).toBe('protected');
  });

  it('홈 폴더는 보호되지만 그 안쪽은 보호되지 않는다', () => {
    // 홈을 접두사 규칙으로 두면 Documents·Downloads 까지 삭제 불가가 되어
    // 정작 정리해야 할 것들을 못 지운다. 홈 자신만 exact 로 보호해야 한다.
    expect(match('C:\\Users\\user').grade).toBe('protected');
    expect(match('C:\\Users\\user\\Documents').grade).toBe('caution');
    expect(match('C:\\Users\\user\\Downloads').grade).toBe('caution');
    expect(match('C:\\Users\\user\\Documents\\사진\\2024').grade).toBe('caution');
  });
});

describe('경로 표기에 흔들리지 않는다', () => {
  it('대소문자가 달라도 같은 판정이 나온다', () => {
    expect(match('c:\\windows\\temp').grade).toBe('reclaimable');
    expect(match('C:\\WINDOWS').grade).toBe('protected');
    expect(match('C:\\Users\\user\\proj\\NODE_MODULES').grade).toBe('reclaimable');
  });

  it('슬래시와 후행 구분자에 흔들리지 않는다', () => {
    expect(match('C:/Windows/Temp/').grade).toBe('reclaimable');
    expect(match('C:/Users/').grade).toBe('protected');
  });
});

describe('경계 조건', () => {
  it('이름 접두사가 겹치는 형제를 하위로 오인하지 않는다', () => {
    // C:\Windows 규칙이 C:\WindowsApps 까지 먹으면 안 된다
    expect(match('C:\\WindowsApps\\something').grade).not.toBe('protected');
    // node_modules 규칙이 node_modules_old 를 먹으면 안 된다
    expect(match('C:\\dev\\proj\\node_modules_old').grade).toBe('caution');
  });

  it('와일드카드는 한 구간만 대신한다', () => {
    // C:\Users\*\AppData\Local\Temp 의 * 가 두 구간을 삼키면 안 된다
    expect(match('C:\\Users\\a\\b\\AppData\\Local\\Temp').grade).not.toBe('reclaimable');
  });
});

describe('규칙 데이터 자체 검증', () => {
  it('id 가 중복되지 않는다', () => {
    const ids = shipped.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('모든 규칙에 한국어 설명이 있다 (FR-024)', () => {
    for (const rule of shipped.rules) {
      expect(rule.explain, `규칙 ${rule.id} 에 설명이 없습니다`).toBeTruthy();
      expect(rule.explain.length).toBeGreaterThan(5);
    }
  });

  it('사용자가 교체한 규칙 파일도 받아들인다 (FR-025)', () => {
    const custom: RuleSet = {
      version: 1,
      rules: [
        {
          id: 'my-cache',
          match: { type: 'basename', value: 'my_cache' },
          grade: 'reclaimable',
          label: '재생성 가능',
          explain: '내가 정한 캐시 폴더입니다.',
        },
      ],
    };
    const custom_match = createMatcher(custom);
    expect(custom_match('C:\\anywhere\\my_cache').grade).toBe('reclaimable');
    expect(custom_match('C:\\anywhere\\my_cache').ruleId).toBe('my-cache');
  });
});
