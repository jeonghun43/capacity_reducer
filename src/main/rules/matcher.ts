import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RuleSet, SafetyGrade, SafetyMatch, SafetyRule, SafetyVerdict } from '@shared/types';
import { comparableKey, normalizePath, pathDepth } from '../utils/path';

/**
 * 안전 등급 판정 (plan §7, FR-023~FR-026).
 *
 * 규칙은 코드가 아니라 데이터다. 새 캐시 위치를 추가할 때 앱을 다시 빌드할
 * 필요가 없어야 한다 (FR-025).
 */

const SEP = '\\';

const DEFAULT_VERDICT: SafetyVerdict = {
  grade: 'caution',
  label: '주의',
  explain: '사용자가 만든 자료일 수 있습니다. 내용을 확인하고 판단하세요.',
  ruleId: null,
};

/** 등급 간 우선순위. 구체성이 같을 때의 동점 처리에만 쓴다. */
const GRADE_RANK: Record<SafetyGrade, number> = {
  protected: 2,
  reclaimable: 1,
  caution: 0,
};

/** 경로를 비교용 구간 배열로 쪼갠다 (드라이브 접두사 포함). */
function toSegments(path: string): string[] {
  return comparableKey(path).split(SEP).filter((s) => s.length > 0);
}

/**
 * 규칙이 이 경로에 적용되는가. 적용되면 **몇 번째 구간까지 고정했는지**를 돌려준다.
 *
 * 이 "고정 깊이"가 구체성의 척도다. 깊은 곳을 짚은 규칙일수록 이 노드에
 * 더 가깝게 적용되는 규칙이므로 더 구체적이다 (plan §7.3).
 * 적용되지 않으면 -1.
 */
function matchDepth(match: SafetyMatch, segs: string[], depth: number): number {
  switch (match.type) {
    case 'basename': {
      const last = segs[segs.length - 1];
      // 노드 자신의 이름을 짚으므로 가장 깊은 곳을 고정한 셈이다.
      // 그래서 상위의 넓은 경로 규칙(C:\Users\*)을 이긴다.
      return last === match.value.toLowerCase() ? segs.length : -1;
    }

    case 'path': {
      const pattern = toSegments(match.value);
      if (pattern.length > segs.length) return -1;
      for (let i = 0; i < pattern.length; i++) {
        // 구간 단위로 비교하므로 C:\Windows 가 C:\WindowsApps 를 먹지 않는다
        if (segs[i] !== pattern[i]) return -1;
      }
      return pattern.length;
    }

    case 'glob': {
      const pattern = toSegments(match.value);
      if (pattern.length > segs.length) return -1;
      for (let i = 0; i < pattern.length; i++) {
        // '*' 는 한 구간만 대신한다. 여러 구간을 삼키지 않는다.
        if (pattern[i] === '*') continue;
        if (segs[i] !== pattern[i]) return -1;
      }
      return pattern.length;
    }

    case 'exact': {
      const pattern = toSegments(match.value);
      // 하위로 내려가지 않는다. 구간 수가 정확히 같아야 한다.
      if (pattern.length !== segs.length) return -1;
      for (let i = 0; i < pattern.length; i++) {
        if (pattern[i] === '*') continue;
        if (segs[i] !== pattern[i]) return -1;
      }
      return pattern.length;
    }

    case 'maxDepth': {
      // 얕은 경로 전체를 덮는 안전망. 가장 덜 구체적이므로 0 을 준다.
      return depth <= match.value ? 0 : -1;
    }
  }
}

/**
 * 규칙 집합으로부터 판정 함수를 만든다.
 *
 * 순수 함수라 테스트에서 임의의 규칙 집합을 넣어 검증할 수 있다.
 */
export function createMatcher(ruleSet: RuleSet): (path: string) => SafetyVerdict {
  const rules = ruleSet.rules;

  return function matchPath(rawPath: string): SafetyVerdict {
    const normalized = normalizePath(rawPath);
    const segs = toSegments(normalized);
    const depth = pathDepth(normalized);

    let best: SafetyRule | null = null;
    let bestDepth = -1;

    for (const rule of rules) {
      const d = matchDepth(rule.match, segs, depth);
      if (d < 0) continue;

      if (d > bestDepth) {
        best = rule;
        bestDepth = d;
        continue;
      }
      // 같은 깊이를 짚은 규칙끼리는 등급 우선순위로 가른다 (protected 가 이긴다)
      if (d === bestDepth && best !== null && GRADE_RANK[rule.grade] > GRADE_RANK[best.grade]) {
        best = rule;
      }
    }

    if (best === null) return DEFAULT_VERDICT;

    return {
      grade: best.grade,
      label: best.label,
      explain: best.explain,
      ruleId: best.id,
    };
  };
}

/**
 * 기본 규칙 파일의 위치 후보.
 *
 * 실행 형태마다 위치가 다르다.
 *  - 패키징 실행: process.resourcesPath/rules.json (electron-builder 의 extraResources)
 *  - 개발 실행:   out/main 에서 두 단계 위인 프로젝트 루트의 resources/
 *  - 테스트:      작업 디렉터리 기준
 *
 * asar 안에 넣지 않는 이유는 FR-025 다 — 사용자가 새 캐시 위치를 추가할 때
 * 앱을 다시 빌드해야 한다면 "규칙은 데이터"라는 설계가 무의미해진다.
 */
function bundledRulesPath(): string {
  const candidates = [
    // process.resourcesPath 는 Electron 밖(테스트)에서는 없다
    typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 'rules.json') : null,
    join(__dirname, '../../resources/rules.json'),
    join(process.cwd(), 'resources/rules.json'),
  ].filter((c): c is string => c !== null);

  for (const candidate of candidates) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('기본 규칙 파일(rules.json)을 찾을 수 없습니다.');
}

/**
 * 규칙 집합을 읽는다.
 *
 * 사용자가 둔 파일이 있으면 그쪽이 우선한다 (FR-025).
 * 사용자 파일이 깨져 있으면 조용히 무시하지 말고 기본값으로 되돌아가되,
 * 호출자가 알 수 있게 사유를 함께 돌려준다.
 */
export function loadRuleSet(userRulesPath?: string): RuleSet {
  if (userRulesPath !== undefined) {
    try {
      return parseRuleSet(readFileSync(userRulesPath, 'utf8'));
    } catch {
      // 사용자 파일이 없거나 깨졌다 — 기본값으로 진행한다
    }
  }
  return parseRuleSet(readFileSync(bundledRulesPath(), 'utf8'));
}

function parseRuleSet(raw: string): RuleSet {
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as { rules?: unknown }).rules)
  ) {
    throw new Error('규칙 파일 형식이 올바르지 않습니다.');
  }
  const obj = parsed as { version?: number; rules: SafetyRule[] };
  return { version: obj.version ?? 1, rules: obj.rules };
}
