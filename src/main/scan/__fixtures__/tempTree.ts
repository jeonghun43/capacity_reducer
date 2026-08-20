import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 순회 테스트용 임시 디렉터리 트리를 만든다.
 *
 * 실제 파일시스템을 쓴다. 순회 엔진이 상대하는 것은 fs 의 실제 동작(링크,
 * 권한 오류, 경계 조건)이므로 fs 를 흉내 내면 검증의 의미가 없다.
 */

export type FileSpec = {
  /** 파일 크기(바이트). 내용은 0 으로 채운다. */
  readonly size: number;
  /** 수정 시각. 생략하면 현재 시각. */
  readonly mtime?: Date;
};

export type TreeSpec = {
  readonly [name: string]: TreeSpec | FileSpec | JunctionSpec;
};

export type JunctionSpec = {
  /** 트리 루트 기준 상대 경로를 가리키는 junction 을 만든다 */
  readonly junctionTo: string;
};

const isFile = (v: TreeSpec[string]): v is FileSpec =>
  typeof v === 'object' && v !== null && 'size' in v;

const isJunction = (v: TreeSpec[string]): v is JunctionSpec =>
  typeof v === 'object' && v !== null && 'junctionTo' in v;

export type TempTree = {
  /** 트리 루트의 절대 경로 */
  readonly root: string;
  /** 루트 기준 상대 경로를 절대 경로로 */
  readonly path: (rel: string) => string;
  readonly cleanup: () => void;
  /**
   * junction 을 실제로 만들 수 있었는지.
   * 환경에 따라 실패할 수 있으므로 테스트는 이 값을 보고 skip 을 결정한다.
   */
  readonly junctionsCreated: boolean;
};

export function createTempTree(spec: TreeSpec): TempTree {
  const root = mkdtempSync(join(tmpdir(), 'scan-'));
  let junctionsCreated = true;

  // junction 은 대상이 먼저 존재해야 하므로 두 번에 나눠 만든다
  const pendingJunctions: Array<{ from: string; to: string }> = [];

  const build = (dir: string, node: TreeSpec): void => {
    for (const [name, value] of Object.entries(node)) {
      const full = join(dir, name);

      if (isJunction(value)) {
        pendingJunctions.push({ from: full, to: join(root, value.junctionTo) });
        continue;
      }

      if (isFile(value)) {
        writeFileSync(full, Buffer.alloc(value.size));
        if (value.mtime) utimesSync(full, value.mtime, value.mtime);
        continue;
      }

      mkdirSync(full, { recursive: true });
      build(full, value);
    }
  };

  build(root, spec);

  for (const { from, to } of pendingJunctions) {
    try {
      // 'junction' 은 Windows 에서 관리자 권한 없이 만들 수 있다.
      // 'symlink' 는 개발자 모드나 관리자 권한이 필요하다.
      symlinkSync(to, from, 'junction');
    } catch {
      junctionsCreated = false;
    }
  }

  return {
    root,
    path: (rel: string) => join(root, rel),
    cleanup: () => {
      // junction 을 따라 들어가 원본을 지우지 않도록 주의해야 하지만,
      // rmSync 는 링크 자체만 지운다.
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    },
    junctionsCreated,
  };
}

/** n 일 전 시각 */
export function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86_400_000);
}

export const MB = 1024 * 1024;
