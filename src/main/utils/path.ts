import { createHash } from 'node:crypto';
import { win32 as p } from 'node:path';

/**
 * 경로 정규화와 비교 유틸.
 *
 * 항상 `path.win32` 를 쓴다. 이 앱은 Windows 전용이고, 명시적으로 고정해두면
 * 테스트가 실행 플랫폼에 좌우되지 않는다.
 *
 * 왜 중요한가: 캐시 키가 경로에서 파생되므로 (plan §9.1), `c:\users` 와
 * `C:\Users\` 가 서로 다른 대상으로 갈리면 같은 폴더의 검사 결과가 두 벌
 * 생긴다 (FR-036 위반). 정규화는 그 단일 진입점이다.
 */

const SEP = '\\';

/** UNC 경로(\\server\share)인지 */
const isUnc = (path: string): boolean => path.startsWith(SEP + SEP);

/**
 * 경로를 정규 표기로 바꾼다.
 *
 * - 슬래시를 역슬래시로 통일
 * - 중복 구분자를 접고 `.` / `..` 를 정리
 * - 드라이브 문자를 대문자로 (그 외 구간의 대소문자는 표시용으로 보존)
 * - 후행 구분자 제거 (단 루트는 `C:\` 형태를 유지)
 */
export function normalizePath(input: string): string {
  if (input.length === 0) return input;

  const raw = input.replace(/\//g, SEP);

  // 'C:' 는 "C 드라이브의 현재 작업 디렉터리"를 뜻하지 루트가 아니다. 위험하므로
  // 루트로 못 박는다. 반드시 normalize 앞에서 해야 한다 — normalize('C:') 는
  // 'C:.' 을 돌려주기 때문에 뒤에서 걸러내면 늦는다.
  const drivePrefixOnly = /^[a-zA-Z]:$/.test(raw);
  let out = p.normalize(drivePrefixOnly ? raw + SEP : raw);

  // 드라이브 문자만 대문자로. 나머지 구간은 사용자에게 보이는 이름이므로 건드리지 않는다.
  if (/^[a-zA-Z]:/.test(out)) out = out[0]!.toUpperCase() + out.slice(1);

  // 후행 구분자 제거 — 단 루트(C:\, \\server\share)는 그대로 둔다
  const root = p.parse(out).root;
  if (out.length > root.length && out.endsWith(SEP)) {
    out = out.slice(0, -1);
  }

  return out;
}

/**
 * 대소문자를 무시한 비교용 표현.
 *
 * Windows 파일시스템은 대소문자를 구분하지 않으므로, **비교와 캐시 키에만** 쓴다.
 * 화면 표시에는 절대 쓰지 않는다 — 사용자가 만든 폴더 이름의 대소문자를 뭉개면 안 된다.
 */
export function comparableKey(path: string): string {
  return normalizePath(path).toLowerCase();
}

/**
 * 캐시 파일명으로 쓸 키 (plan §9.1).
 * 경로를 그대로 파일명에 넣을 수 없으므로(구분자·길이 제한) 해시로 바꾼다.
 */
export function cacheKeyFor(path: string): string {
  return createHash('sha1').update(comparableKey(path), 'utf8').digest('hex');
}

/** 경로를 구분자로 쪼갠 구간들. 루트 접두사는 제외한다. */
function segments(path: string): string[] {
  const norm = normalizePath(path);
  const root = p.parse(norm).root; // 'C:\' 또는 '\\server\share\'
  return norm
    .slice(root.length)
    .split(SEP)
    .filter((s) => s.length > 0);
}

/**
 * 루트로부터의 깊이. `C:\` 는 0, `C:\Users` 는 1.
 * 보호 규칙의 maxDepth 판정에 쓴다 (plan §7.2) — 얕은 경로는 삭제를 막는다.
 */
export function pathDepth(path: string): number {
  return segments(path).length;
}

/** 비교용 접두사. 항상 구분자로 끝나게 만들어 경계 검사를 안전하게 한다. */
function boundaryPrefix(path: string): string {
  const key = comparableKey(path);
  return key.endsWith(SEP) ? key : key + SEP;
}

/**
 * `ancestor` 가 `descendant` 의 상위 경로인가.
 *
 * 단순 `startsWith` 로 하면 `C:\Users` 가 `C:\UsersData` 의 상위로 잘못 나온다.
 * 반드시 구분자 경계까지 확인해야 한다. 자기 자신은 상위로 치지 않는다.
 */
export function isAncestorOf(ancestor: string, descendant: string): boolean {
  const a = comparableKey(ancestor);
  const d = comparableKey(descendant);
  if (a === d) return false;
  return d.startsWith(boundaryPrefix(ancestor));
}

/**
 * `candidate` 가 `root` 바깥으로 벗어나는가.
 *
 * 보호 관문(plan §8.2)이 쓰는 검사다. `..` 를 통한 이탈은 normalizePath 가
 * 먼저 접어버리므로, 접은 결과가 여전히 루트 안에 있는지를 본다.
 * 루트 자기 자신은 이탈이 아니다.
 */
export function escapesRoot(root: string, candidate: string): boolean {
  if (comparableKey(root) === comparableKey(candidate)) return false;
  return !isAncestorOf(root, candidate);
}

/** 표시용 이름. 루트면 드라이브 표기, 아니면 마지막 구간. */
export function displayName(path: string): string {
  const norm = normalizePath(path);
  const segs = segments(norm);
  if (segs.length === 0) {
    const root = p.parse(norm).root.replace(/\\$/, '');
    return `${root} 드라이브`;
  }
  return segs[segs.length - 1]!;
}
