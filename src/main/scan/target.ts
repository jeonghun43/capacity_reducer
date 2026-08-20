import { opendirSync, realpathSync, statSync } from 'node:fs';
import { win32 as p } from 'node:path';
import type { ScanTarget, TargetValidation } from '@shared/types';
import { displayName, normalizePath, pathDepth } from '../utils/path';

/**
 * 검사 대상 검증 (plan §4, FR-003, FR-005).
 *
 * 엔진은 "C: 전체"를 특수 케이스로 두지 않는다. 모든 검사가 `rootPath` 하나로
 * 일반화되고, `C:\` 는 그중 하나일 뿐이다 (FR-004).
 */

/** 앱 기동 시의 기본 대상 (FR-001) */
export const DEFAULT_TARGET: ScanTarget = {
  rootPath: 'C:\\',
  label: 'C: 드라이브',
  kind: 'drive',
};

function toTarget(rootPath: string): ScanTarget {
  const normalized = normalizePath(rootPath);
  const kind: ScanTarget['kind'] = pathDepth(normalized) === 0 ? 'drive' : 'folder';
  return {
    rootPath: normalized,
    label: displayName(normalized),
    kind,
  };
}

/**
 * 검사를 시작하기 전에 대상을 확인한다.
 *
 * 실패하면 검사를 시작하지 않고 사유를 돌려준다 (FR-003). 검사를 시작한 뒤
 * 실패하는 것보다 낫다 — 사용자가 몇 분을 기다린 끝에 빈 결과를 보게 되면
 * 무엇이 잘못됐는지 알 수 없다.
 */
export function validateTarget(rawPath: string): TargetValidation {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return { ok: false, reason: 'not-found' };
  }

  const trimmed = rawPath.trim().replace(/^"(.*)"$/, '$1'); // 탐색기에서 복사하면 따옴표가 붙는다

  if (!p.isAbsolute(trimmed)) {
    return { ok: false, reason: 'not-found' };
  }

  let resolved = normalizePath(trimmed);

  // 1) 존재하는가 / 디렉터리인가
  let stats;
  try {
    stats = statSync(resolved);
  } catch {
    return { ok: false, reason: 'not-found' };
  }

  if (!stats.isDirectory()) {
    return { ok: false, reason: 'not-directory' };
  }

  // 2) 루트가 링크면 한 번만 실제 경로로 해석한다 (plan §4).
  //    하위의 링크는 계속 건너뛴다 — 루트만 예외인 이유는, 사용자가 링크 경로를
  //    직접 지정했다면 그 대상을 보겠다는 의도가 명확하기 때문이다.
  try {
    resolved = normalizePath(realpathSync(resolved));
  } catch {
    // 해석에 실패하면 원래 경로로 계속한다
  }

  // 3) 실제로 읽을 수 있는가. statSync 가 통과해도 열지 못하는 경우가 있다.
  try {
    opendirSync(resolved).closeSync();
  } catch {
    return { ok: false, reason: 'not-readable' };
  }

  return { ok: true, target: toTarget(resolved) };
}
