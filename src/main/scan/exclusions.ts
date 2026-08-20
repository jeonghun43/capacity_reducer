/**
 * 순회 자체를 건너뛰는 위치 (plan §5.3).
 *
 * 읽을 수 없거나, 읽어도 사용자에게 의미가 없거나, 크기를 세면 오히려
 * 오해를 부르는 항목들이다. 안전 규칙(rules.json)과는 다른 층위다 —
 * 저쪽은 "지워도 되는가"를 판정하고, 이쪽은 "들여다볼 가치가 있는가"를 정한다.
 */

/** 어느 깊이에서든 이름이 일치하면 건너뛴다 */
const EXCLUDED_NAMES = new Set(
  [
    'System Volume Information',
    '$Recycle.Bin',
    '$RECYCLE.BIN',
    'DumpStack.log.tmp',
  ].map((n) => n.toLowerCase()),
);

/**
 * 크기는 기록하되 내용은 보지 않는 시스템 파일.
 * 삭제 불가이며, 사용자가 왜 큰지 궁금해할 만한 것들이다.
 */
const SYSTEM_FILES = new Set(
  ['pagefile.sys', 'hiberfil.sys', 'swapfile.sys'].map((n) => n.toLowerCase()),
);

/** 드라이브 루트 바로 아래에서만 건너뛰는 경로 */
const ROOT_ONLY_EXCLUDED = new Set(['$windows.~bt', '$windows.~ws', 'recovery'].map((n) => n));

export function isExcludedName(name: string, isAtDriveRoot: boolean): boolean {
  const lower = name.toLowerCase();
  if (EXCLUDED_NAMES.has(lower)) return true;
  if (isAtDriveRoot && ROOT_ONLY_EXCLUDED.has(lower)) return true;
  return false;
}

export function isSystemFile(name: string): boolean {
  return SYSTEM_FILES.has(name.toLowerCase());
}

/** C:\Windows\CSC 처럼 전체 경로로만 판별되는 제외 대상 */
const EXCLUDED_PATHS = ['c:\\windows\\csc', 'c:\\windows\\installer\\$patchcache$'];

export function isExcludedPath(comparablePath: string): boolean {
  return EXCLUDED_PATHS.includes(comparablePath);
}
