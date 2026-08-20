import { existsSync } from 'node:fs';
import { win32 as p } from 'node:path';
import type { GuardRejection, SafetyVerdict } from '@shared/types';
import { createMatcher, loadRuleSet } from '../rules/matcher';
import { escapesRoot, normalizePath, pathDepth } from '../utils/path';

/**
 * 삭제 최종 관문 (plan §8.2).
 *
 * **렌더러가 보낸 경로를 신뢰하지 않는다.** 렌더러의 삭제 버튼 비활성화(FR-029)는
 * UX 편의일 뿐이고, 실제 안전장치는 여기다. 삭제를 수행하는 모든 경로는
 * 반드시 이 함수를 먼저 통과해야 한다.
 *
 * 특히 FR-030: 사용자가 시스템 폴더를 검사 대상 최상위로 지정하더라도
 * 보호가 풀리지 않는다. 판정은 **항상 노드의 절대 경로 기준**이며,
 * 검사 루트 기준 상대 경로가 아니다.
 */

export type GuardResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: GuardRejection; readonly explain: string };

const EXPLAIN: Record<GuardRejection, string> = {
  'protected-path': '운영체제나 설치된 프로그램에 필요한 위치입니다.',
  'outside-session-root': '현재 검사 중인 위치 바깥입니다.',
  'not-absolute': '전체 경로가 아닙니다.',
  'path-escape': '허용되지 않은 경로 형식입니다.',
  'not-found': '경로를 찾을 수 없습니다.',
};

const reject = (reason: GuardRejection): GuardResult => ({
  ok: false,
  reason,
  explain: EXPLAIN[reason],
});

/** 규칙 파일은 한 번만 읽는다. 삭제 요청마다 디스크를 두드릴 이유가 없다. */
let cachedMatcher: ((path: string) => SafetyVerdict) | null = null;

function matcher(): (path: string) => SafetyVerdict {
  cachedMatcher ??= createMatcher(loadRuleSet());
  return cachedMatcher;
}

/** 규칙 파일이 바뀌었을 때 다시 읽게 한다 (설정에서 규칙을 고친 직후 등). */
export function resetGuardCache(): void {
  cachedMatcher = null;
}

/**
 * 파일시스템을 건드리지 않는 정책 검사.
 *
 * 순수 함수라 존재하지 않는 경로로도 검증할 수 있고, 테스트가 실제 시스템 폴더를
 * 만들 필요가 없다.
 */
export function checkDeletePolicy(rawPath: string, sessionRoot: string): GuardResult {
  // 1) 절대 경로여야 한다. 상대 경로는 무엇을 기준으로 삼을지 알 수 없으므로 거부한다.
  //    정규화 전에 본다 — normalize 는 상대 경로도 그럴듯하게 만들어버린다.
  if (!p.isAbsolute(rawPath)) return reject('not-absolute');

  // 2) 정규화. 여기서 '..' 가 접히므로 이후 검사는 접힌 결과를 대상으로 한다.
  const path = normalizePath(rawPath);
  const root = normalizePath(sessionRoot);

  // 3) 보호 규칙을 절대 경로 기준으로 적용한다 (FR-030).
  //    이 검사를 세션 루트 검사보다 **먼저** 한다. 시스템 폴더를 루트로 지정한
  //    경우에도 보호가 걸리게 하기 위해서다.
  if (matcher()(path).grade === 'protected') return reject('protected-path');

  // 4) 깊이 안전망. 규칙 파일을 사용자가 고치더라도 최상위는 지켜진다 (plan §7.2).
  if (pathDepth(path) <= 1) return reject('protected-path');

  // 5) 현재 검사 세션의 루트 안에 있어야 한다.
  //    화면에 보이지 않는 것을 지우는 일이 없게 하는 방어선이다.
  if (escapesRoot(root, path)) return reject('outside-session-root');

  return { ok: true, path };
}

/**
 * 정책 검사 + 실제 존재 확인.
 *
 * 삭제를 실행하기 직전에 호출한다.
 */
export function assertDeletable(rawPath: string, sessionRoot: string): GuardResult {
  const policy = checkDeletePolicy(rawPath, sessionRoot);
  if (!policy.ok) return policy;

  if (!existsSync(policy.path)) return reject('not-found');

  return policy;
}
