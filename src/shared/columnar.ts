import type { FsNode } from './types';

/**
 * 노드 배열의 열 지향 표현.
 *
 * 두 곳에서 쓴다.
 *  - 캐시 파일 (plan §9.1): 필드 이름이 노드마다 반복되지 않아 파일이 작고
 *    JSON 파싱이 빠르다. SC-4(재실행 3초 이내)를 지키려면 필요하다.
 *  - IPC 전송 (plan §10.2): 25만 개 객체를 구조적 복제로 넘기면 렌더러가
 *    한참 멈춘다. 숫자 배열 9개는 훨씬 싸게 건너간다.
 *
 * 실측 기준 C 드라이브 전체가 25만 노드다. 객체 배열로 다루면
 * 직렬화와 복제 비용이 그대로 사용자 대기 시간이 된다.
 */
export type ColumnarNodes = {
  readonly name: string[];
  readonly size: number[];
  readonly mtimeMs: number[];
  readonly flags: number[];
  readonly parent: number[];
  readonly firstChild: number[];
  readonly nextSibling: number[];
  readonly otherFilesSize: number[];
  readonly otherFilesCount: number[];
};

export function toColumns(nodes: readonly FsNode[]): ColumnarNodes {
  const n = nodes.length;
  const columns: ColumnarNodes = {
    name: new Array<string>(n),
    size: new Array<number>(n),
    mtimeMs: new Array<number>(n),
    flags: new Array<number>(n),
    parent: new Array<number>(n),
    firstChild: new Array<number>(n),
    nextSibling: new Array<number>(n),
    otherFilesSize: new Array<number>(n),
    otherFilesCount: new Array<number>(n),
  };

  for (let i = 0; i < n; i++) {
    const node = nodes[i]!;
    columns.name[i] = node.name;
    columns.size[i] = node.size;
    // mtime 을 밀리초 소수점까지 보관할 이유가 없다. 정수로 줄이면 파일이 작아진다.
    columns.mtimeMs[i] = Math.round(node.mtimeMs);
    columns.flags[i] = node.flags;
    columns.parent[i] = node.parent;
    columns.firstChild[i] = node.firstChild;
    columns.nextSibling[i] = node.nextSibling;
    columns.otherFilesSize[i] = node.otherFilesSize;
    columns.otherFilesCount[i] = node.otherFilesCount;
  }

  return columns;
}

export function fromColumns(columns: ColumnarNodes): FsNode[] {
  const n = columns.name.length;
  const nodes = new Array<FsNode>(n);
  for (let i = 0; i < n; i++) {
    nodes[i] = {
      name: columns.name[i]!,
      size: columns.size[i]!,
      mtimeMs: columns.mtimeMs[i]!,
      flags: columns.flags[i]!,
      parent: columns.parent[i]!,
      firstChild: columns.firstChild[i]!,
      nextSibling: columns.nextSibling[i]!,
      otherFilesSize: columns.otherFilesSize[i]!,
      otherFilesCount: columns.otherFilesCount[i]!,
    };
  }
  return nodes;
}

/** 열 지향 데이터가 최소한의 형태를 갖췄는지 */
export function isColumnarNodes(value: unknown): value is ColumnarNodes {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as ColumnarNodes).name) &&
    Array.isArray((value as ColumnarNodes).size)
  );
}
