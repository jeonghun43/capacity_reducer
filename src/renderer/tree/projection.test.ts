import { describe, expect, it } from 'vitest';
import { NodeFlag, type FsNode } from '@shared/types';
import { project } from './projection';
import { computeVisibility, isDirectMatch, NO_FILTER, type FilterConfig } from './filter';
import { makeComparator, nextSort, DEFAULT_SORT } from './sort';

/**
 * 화면 투영 검증 (T037, T040, T043).
 *
 * 여기가 틀리면 사용자는 잘못된 순서나 빠진 항목을 보게 된다. 노드 배열 자체는
 * 이미 검증된 상태이므로, 이 층의 관심사는 "무엇을 어떤 순서로 보여줄 것인가"다.
 */

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

type Spec = {
  name: string;
  size?: number;
  ageDays?: number;
  flags?: number;
  otherCount?: number;
  children?: Spec[];
};

/** 사양으로부터 평면 노드 배열을 만든다 (부모가 항상 자식보다 앞에 온다) */
function build(spec: Spec): FsNode[] {
  const nodes: FsNode[] = [];

  const add = (s: Spec, parent: number): number => {
    const index = nodes.length;
    nodes.push({
      name: s.name,
      size: s.size ?? 0,
      mtimeMs: NOW - (s.ageDays ?? 0) * DAY,
      flags: s.flags ?? NodeFlag.Directory,
      parent,
      firstChild: -1,
      nextSibling: -1,
      otherFilesSize: (s.otherCount ?? 0) * 1024,
      otherFilesCount: s.otherCount ?? 0,
    });

    let last = -1;
    for (const child of s.children ?? []) {
      const ci = add(child, index);
      if (last === -1) nodes[index]!.firstChild = ci;
      else nodes[last]!.nextSibling = ci;
      last = ci;
    }
    return index;
  };

  add(spec, -1);
  return nodes;
}

const names = (nodes: FsNode[], rows: ReturnType<typeof project>['rows']): string[] =>
  rows.map((r) =>
    r.kind === 'node' ? nodes[r.index]!.name : `[기타:${nodes[r.parentIndex]!.name}]`,
  );

const sample = (): FsNode[] =>
  build({
    name: 'root',
    children: [
      { name: 'small', size: 100 },
      { name: 'huge', size: 900, children: [{ name: 'inner', size: 900 }] },
      { name: 'mid', size: 500 },
    ],
  });

describe('기본 투영 (FR-012)', () => {
  it('루트 자신은 행이 되지 않는다', () => {
    const nodes = sample();
    const { rows } = project({ nodes, expanded: new Set() });
    expect(names(nodes, rows)).not.toContain('root');
  });

  it('접혀 있으면 최상위 항목만, 크기 내림차순으로 나온다', () => {
    const nodes = sample();
    const { rows } = project({ nodes, expanded: new Set() });
    expect(names(nodes, rows)).toEqual(['huge', 'mid', 'small']);
  });

  it('펼치면 하위가 바로 뒤에 들어간다 (FR-015)', () => {
    const nodes = sample();
    const hugeIndex = nodes.findIndex((n) => n.name === 'huge');
    const { rows } = project({ nodes, expanded: new Set([hugeIndex]) });
    expect(names(nodes, rows)).toEqual(['huge', 'inner', 'mid', 'small']);
  });

  it('깊이가 올바르게 매겨진다', () => {
    const nodes = sample();
    const hugeIndex = nodes.findIndex((n) => n.name === 'huge');
    const { rows } = project({ nodes, expanded: new Set([hugeIndex]) });
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 0, 0]);
  });

  it('빈 배열에서 터지지 않는다', () => {
    expect(project({ nodes: [], expanded: new Set() }).rows).toEqual([]);
  });
});

describe('펼치지 않은 하위는 행을 만들지 않는다 (FR-016 성능 전제)', () => {
  it('접힌 큰 트리에서 행 수가 최상위 개수와 같다', () => {
    const children: Spec[] = [];
    for (let i = 0; i < 50; i++) {
      children.push({
        name: `top${i}`,
        size: i,
        children: Array.from({ length: 200 }, (_, j) => ({ name: `deep${i}-${j}`, size: j })),
      });
    }
    const nodes = build({ name: 'root', children });
    expect(nodes.length).toBe(1 + 50 + 50 * 200);

    // 1만 개가 넘는 노드지만 접혀 있으면 화면 행은 50개뿐이어야 한다
    const { rows } = project({ nodes, expanded: new Set() });
    expect(rows).toHaveLength(50);
  });
});

describe('축약된 소용량 파일 줄 (plan 6.1절)', () => {
  it('펼쳤을 때 자식들 뒤에 한 줄로 붙는다', () => {
    const nodes = build({
      name: 'root',
      children: [
        { name: 'folder', size: 100, otherCount: 12, children: [{ name: 'big', size: 90 }] },
      ],
    });
    const folderIndex = nodes.findIndex((n) => n.name === 'folder');
    const { rows } = project({ nodes, expanded: new Set([folderIndex]) });

    expect(names(nodes, rows)).toEqual(['folder', 'big', '[기타:folder]']);
  });

  it('접혀 있으면 나오지 않는다', () => {
    const nodes = build({ name: 'root', children: [{ name: 'folder', otherCount: 12 }] });
    const { rows } = project({ nodes, expanded: new Set() });
    expect(names(nodes, rows)).toEqual(['folder']);
  });

  it('축약된 파일이 없으면 줄도 없다', () => {
    const nodes = build({ name: 'root', children: [{ name: 'folder', otherCount: 0 }] });
    const folderIndex = nodes.findIndex((n) => n.name === 'folder');
    const { rows } = project({ nodes, expanded: new Set([folderIndex]) });
    expect(names(nodes, rows)).toEqual(['folder']);
  });
});

describe('정렬 (T040)', () => {
  it('이름 오름차순', () => {
    const nodes = sample();
    const { rows } = project({
      nodes,
      expanded: new Set(),
      sort: { key: 'name', direction: 'asc' },
    });
    expect(names(nodes, rows)).toEqual(['huge', 'mid', 'small']);
  });

  it('수정일 최신순', () => {
    const nodes = build({
      name: 'root',
      children: [
        { name: 'old', ageDays: 900 },
        { name: 'new', ageDays: 1 },
        { name: 'mid', ageDays: 100 },
      ],
    });
    const { rows } = project({
      nodes,
      expanded: new Set(),
      sort: { key: 'modified', direction: 'desc' },
    });
    expect(names(nodes, rows)).toEqual(['new', 'mid', 'old']);
  });

  it('펼친 하위도 같은 기준으로 정렬된다 (FR-015)', () => {
    const nodes = build({
      name: 'root',
      children: [
        {
          name: 'parent',
          size: 100,
          children: [
            { name: 'c-small', size: 1 },
            { name: 'c-big', size: 99 },
          ],
        },
      ],
    });
    const parentIndex = nodes.findIndex((n) => n.name === 'parent');
    const { rows } = project({ nodes, expanded: new Set([parentIndex]) });
    expect(names(nodes, rows)).toEqual(['parent', 'c-big', 'c-small']);
  });

  it('크기가 같으면 이름으로 안정적으로 정렬된다', () => {
    const nodes = build({
      name: 'root',
      children: [
        { name: 'b', size: 5 },
        { name: 'a', size: 5 },
        { name: 'c', size: 5 },
      ],
    });
    const { rows } = project({ nodes, expanded: new Set() });
    expect(names(nodes, rows)).toEqual(['a', 'b', 'c']);
  });

  it('열 머리글 토글이 방향을 뒤집는다', () => {
    expect(nextSort(DEFAULT_SORT, 'size')).toEqual({ key: 'size', direction: 'asc' });
    expect(nextSort(DEFAULT_SORT, 'name')).toEqual({ key: 'name', direction: 'asc' });
    expect(nextSort(DEFAULT_SORT, 'modified')).toEqual({ key: 'modified', direction: 'desc' });
  });

  it('comparator 는 대칭이다', () => {
    const cmp = makeComparator({ key: 'size', direction: 'desc' });
    const nodes = sample();
    expect(Math.sign(cmp(nodes[1]!, nodes[2]!))).toBe(-Math.sign(cmp(nodes[2]!, nodes[1]!)));
  });
});

describe('필터 (T043, FR-021/026/040)', () => {
  const tree = (): FsNode[] =>
    build({
      name: 'root',
      children: [
        {
          name: 'projects',
          children: [
            {
              name: 'node_modules',
              size: 500,
              ageDays: 3,
              flags: NodeFlag.Directory | NodeFlag.Reclaimable,
            },
            { name: 'src', size: 10, ageDays: 3 },
          ],
        },
        { name: 'archive', size: 900, ageDays: 800 },
        {
          name: 'Windows',
          size: 100,
          ageDays: 1,
          flags: NodeFlag.Directory | NodeFlag.Protected,
        },
      ],
    });

  const run = (filter: FilterConfig): string[] => {
    const nodes = tree();
    const all = new Set(nodes.map((_, i) => i));
    return names(nodes, project({ nodes, expanded: all, filter, now: NOW }).rows);
  };

  it('기간 필터가 오래된 것만 남긴다 (FR-021)', () => {
    expect(run({ ...NO_FILTER, age: '2y' })).toEqual(['archive']);
  });

  it('안전 태그 필터 (FR-026)', () => {
    // node_modules 에 도달하려면 경로 유지를 위해 부모 projects 도 남아야 한다
    expect(run({ ...NO_FILTER, safety: 'reclaimable' })).toEqual(['projects', 'node_modules']);
    expect(run({ ...NO_FILTER, safety: 'protected' })).toEqual(['Windows']);
  });

  it('이름 검색 (FR-040)', () => {
    expect(run({ ...NO_FILTER, query: 'node' })).toEqual(['projects', 'node_modules']);
  });

  it('대소문자를 가리지 않는다', () => {
    expect(run({ ...NO_FILTER, query: 'NODE_MODULES' })).toEqual(['projects', 'node_modules']);
  });

  it('조건에 맞는 항목이 없으면 빈 목록이다', () => {
    expect(run({ ...NO_FILTER, query: '존재하지않는이름' })).toEqual([]);
  });

  it('필터가 없으면 전부 보인다', () => {
    const nodes = tree();
    const visible = computeVisibility(nodes, NO_FILTER, NOW);
    expect(Array.from(visible).every((v) => v === 1)).toBe(true);
  });

  it('경로 유지를 위해 남은 부모와 실제 일치를 구분한다', () => {
    const nodes = tree();
    const filter: FilterConfig = { ...NO_FILTER, query: 'node' };
    const projects = nodes.find((n) => n.name === 'projects')!;
    const target = nodes.find((n) => n.name === 'node_modules')!;

    expect(isDirectMatch(target, filter, NOW)).toBe(true);
    expect(isDirectMatch(projects, filter, NOW)).toBe(false);
  });

  it('필터는 원본 노드 배열을 건드리지 않는다', () => {
    const nodes = tree();
    const before = JSON.stringify(nodes);
    project({ nodes, expanded: new Set(), filter: { ...NO_FILTER, query: 'node' }, now: NOW });
    expect(JSON.stringify(nodes)).toBe(before);
  });
});
