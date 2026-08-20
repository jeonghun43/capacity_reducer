/**
 * main / preload / renderer 가 공유하는 타입 (plan §4, §6.1).
 *
 * 이 파일은 어느 쪽 런타임에도 의존하지 않는다. Node API 도, DOM 도 쓰지 않는다.
 */

// ─────────────────────────────────────────────────────────────
// 검사 대상 (plan §4, FR-001~FR-005)
// ─────────────────────────────────────────────────────────────

/**
 * 검사를 시작할 최상위 위치.
 *
 * 중요: C 드라이브 전체 검사는 특수 케이스가 아니다. `rootPath = 'C:\'` 인
 * 평범한 대상일 뿐이다 (FR-004). `kind` 는 화면 표시에만 쓰이며 로직을 가르지 않는다.
 */
export type ScanTarget = {
  /** 정규화된 절대 경로. 캐시 키가 여기서 파생된다. */
  readonly rootPath: string;
  /** 화면 표시용 이름 (예: 'C: 드라이브', 'Downloads') */
  readonly label: string;
  readonly kind: 'drive' | 'folder';
};

/** 검사 대상 검증 결과 (FR-003) */
export type TargetValidation =
  | { readonly ok: true; readonly target: ScanTarget }
  | { readonly ok: false; readonly reason: TargetError };

export type TargetError = 'not-found' | 'not-directory' | 'not-readable' | 'unknown';

// ─────────────────────────────────────────────────────────────
// 노드 (plan §6.1)
// ─────────────────────────────────────────────────────────────

/**
 * 노드 플래그. 하나의 정수 비트필드로 두어 직렬화 크기를 줄인다.
 * 전체 드라이브 검사에서 노드는 수만~수십만 개가 된다.
 */
export const NodeFlag = {
  /** 디렉터리 */
  Directory: 1 << 0,
  /** 권한 등의 이유로 크기를 확인하지 못함 (FR-008) */
  Inaccessible: 1 << 1,
  /** 링크(junction/symlink). 중복 계산을 막기 위해 따라가지 않았다 (plan §5.2) */
  Link: 1 << 2,
  /** 안전 등급: 재생성 가능 (FR-023) */
  Reclaimable: 1 << 3,
  /** 안전 등급: 보호됨 — 삭제 차단 (FR-029) */
  Protected: 1 << 4,
} as const;

export type NodeFlags = number;

export const hasFlag = (flags: NodeFlags, flag: number): boolean => (flags & flag) !== 0;

/**
 * 결과 트리의 노드 하나.
 *
 * 트리를 중첩 객체가 아니라 **평면 배열 + 인덱스 링크**로 표현한다 (plan §6.1).
 * 직렬화가 빠르고 GC 압력이 낮으며, 가상 스크롤에서 필요한 구간만 훑기 좋다.
 * 인덱스 필드는 모두 `nodes` 배열의 첨자이며, 없으면 -1 이다.
 */
export type FsNode = {
  name: string;
  /** 하위 전체 합계 (FR-013). 축약된 소용량 파일도 포함한다. */
  size: number;
  /** 하위 트리에서 가장 최근 수정 시각 (FR-019). atime 은 쓰지 않는다 (FR-022). */
  mtimeMs: number;
  flags: NodeFlags;
  /** 부모 인덱스. 루트는 -1 */
  parent: number;
  /** 첫 자식 인덱스. 없으면 -1 */
  firstChild: number;
  /** 다음 형제 인덱스. 없으면 -1 */
  nextSibling: number;
  /** 개별 노드로 만들지 않고 합산한 소용량 파일들의 크기 (plan §6.1) */
  otherFilesSize: number;
  otherFilesCount: number;
};

/** 노드 인덱스로부터 전체 경로를 복원할 때 쓰는 최소 정보 */
export const NO_INDEX = -1;

// ─────────────────────────────────────────────────────────────
// 안전 등급 (plan §7, FR-023~FR-026)
// ─────────────────────────────────────────────────────────────

export type SafetyGrade = 'reclaimable' | 'caution' | 'protected';

export type SafetyRule = {
  readonly id: string;
  readonly match: SafetyMatch;
  readonly grade: SafetyGrade;
  readonly label: string;
  /** 왜 안전한지 / 왜 못 지우는지에 대한 한국어 설명 (FR-024) */
  readonly explain: string;
};

export type SafetyMatch =
  /** 폴더 이름이 정확히 일치 (예: node_modules). 어느 깊이에 있든 걸린다. */
  | { readonly type: 'basename'; readonly value: string }
  /** 경로 접두사가 일치 (예: C:\Windows). **하위 전체에 적용된다.** */
  | { readonly type: 'path'; readonly value: string }
  /**
   * 그 경로 하나에만 적용된다. 하위로 내려가지 않는다.
   * 사용자 홈처럼 "폴더 자체는 못 지우지만 안쪽은 정리해야 하는" 경우에 쓴다.
   * 와일드카드 `*` 를 쓸 수 있다 (한 구간).
   */
  | { readonly type: 'exact'; readonly value: string }
  /** 와일드카드 경로 (예: **\AppData\Local\*\Cache) */
  | { readonly type: 'glob'; readonly value: string }
  /** 경로 깊이가 N 이하 (드라이브 루트와 C:\Users 같은 최상위 보호용) */
  | { readonly type: 'maxDepth'; readonly value: number };

export type SafetyVerdict = {
  readonly grade: SafetyGrade;
  readonly label: string;
  readonly explain: string;
  /** 판정 근거가 된 규칙 id. 기본값 판정이면 null */
  readonly ruleId: string | null;
};

export type RuleSet = {
  readonly version: number;
  readonly rules: readonly SafetyRule[];
};

// ─────────────────────────────────────────────────────────────
// 검사 세션 (FR-006~FR-009)
// ─────────────────────────────────────────────────────────────

export type ScanProgress = {
  readonly sessionId: string;
  readonly currentPath: string;
  readonly bytesFound: number;
  readonly itemsSeen: number;
};

export type ScanSummary = {
  readonly sessionId: string;
  readonly target: ScanTarget;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly totalSize: number;
  readonly nodeCount: number;
  /** 권한 등으로 확인하지 못한 위치 수 (FR-009) */
  readonly skippedCount: number;
  readonly canceled: boolean;
};

export type ScanEvent =
  | { readonly type: 'progress'; readonly progress: ScanProgress }
  | { readonly type: 'done'; readonly summary: ScanSummary; readonly nodes: FsNode[] };

// ─────────────────────────────────────────────────────────────
// 캐시 (plan §9.1, FR-034~FR-037)
// ─────────────────────────────────────────────────────────────

/** 캐시 파일 스키마 버전. 구조가 바뀌면 올린다. 불일치하면 캐시를 무시한다. */
export const CACHE_SCHEMA_VERSION = 1;

export type CachedScan = {
  readonly schemaVersion: number;
  readonly target: ScanTarget;
  readonly scannedAt: number;
  readonly totalSize: number;
  readonly skippedCount: number;
  readonly nodes: FsNode[];
};

export type RecentEntry = {
  readonly rootPath: string;
  readonly label: string;
  readonly kind: ScanTarget['kind'];
  readonly scannedAt: number;
  readonly totalSize: number;
  readonly nodeCount: number;
};

// ─────────────────────────────────────────────────────────────
// 삭제 (FR-027~FR-033)
// ─────────────────────────────────────────────────────────────

export type DeleteFailure = {
  readonly path: string;
  readonly reason: string;
};

export type DeleteResult = {
  readonly ok: boolean;
  readonly freedBytes: number;
  /** 부분 실패 시 개별 사유 (FR-033) */
  readonly failures: readonly DeleteFailure[];
};

/** 삭제가 차단된 이유. main 프로세스의 보호 관문이 반환한다 (plan §8.2). */
export type GuardRejection =
  | 'protected-path'
  | 'outside-session-root'
  | 'not-absolute'
  | 'path-escape'
  | 'not-found';
