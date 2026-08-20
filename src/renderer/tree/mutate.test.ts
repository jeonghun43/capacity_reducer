import { describe, expect, it } from 'vitest';
import { NodeFlag, type FsNode } from '@shared/types';
import { maxSiblingSize, removeNode } from './mutate';
import { project } from './projection';

/**
 * 삭제 후 트리 갱신 검증 (T048, FR-031).
 *
 * 삭제한 항목이 목록에서 사라지고, **모든 상위 폴더의 크기가 다시 계산**되어야 한다.
 * 여기가 틀리면 사용자는 지운 뒤에도 줄지 않는 숫자를 보게 되고 도구를 믿지 않게 된다.
 */

const node = (name: string, size: number, parent: number): FsNode => ({
  name,
  size,
  mtimeMs: 1000,
  flags: NodeFlag.Directory,
  parent,
  firstChild: -1,
  nextSibling: -1,
  otherFilesSize: 0,
  otherFilesCount: 0,
});

/**
 * root(1000)
 *  ├ a(600)
 *  │  ├ a1(400)
 *  │  └ a2(200)
 *  └ b(400)
 */
function tree(): FsNode[] {
  const nodes = [
    node('root', 1000, -1),
    node('a', 600, 0),
    node('a1', 400, 1),
    node('a2', 200, 1),
    node('b', 400, 0),
  ];
  nodes[0]!.firstChild = 1;
  nodes[1]!.nextSibling = 4;
  nodes[1]!.firstChild = 2;
  nodes[2]!.nextSibling = 3;
  return nodes;
}

const visibleNames = (nodes: FsNode[]): string[] => {
  const expanded = new Set(nodes.map((_, i) => i));
  return project({ nodes, expanded }).rows.map((r) =>
    r.kind === 'node' ? nodes[r.index]!.name : 'other',
  );
};

describe('삭제 후 크기 재계산 (FR-031)', () => {
  it('조상 크기가 전부 줄어든다', () => {
    const { nodes, freedBytes } = removeNode(tree(), 2); // a1(400) 삭제

    expect(freedBytes).toBe(400);
    expect(nodes[1]!.size).toBe(200); // a: 600 → 200
    expect(nodes[0]!.size).toBe(600); // root: 1000 → 600
  });

  it('형제는 건드리지 않는다', () => {
    const { nodes } = removeNode(tree(), 2);
    expect(nodes[3]!.size).toBe(200); // a2
    expect(nodes[4]!.size).toBe(400); // b
  });

  it('삭제한 항목이 목록에서 사라진다', () => {
    const before = tree();
    expect(visibleNames(before)).toEqual(['a', 'a1', 'a2', 'b']);

    const { nodes } = removeNode(before, 2);
    // a 가 600 -> 200 으로 줄면서 b(400) 보다 작아졌다.
    // 크기 재계산이 정렬에 즉시 반영되는 것이 옳은 동작이다 (FR-012, FR-031).
    expect(visibleNames(nodes)).toEqual(['b', 'a', 'a2']);
  });

  it('첫 자식을 지워도 형제 연결이 유지된다', () => {
    const { nodes } = removeNode(tree(), 2); // a1 은 a 의 첫 자식
    expect(nodes[1]!.firstChild).toBe(3);
    expect(visibleNames(nodes)).toEqual(['b', 'a', 'a2']);
  });

  it('가운데/마지막 자식을 지워도 연결이 유지된다', () => {
    const { nodes } = removeNode(tree(), 3); // a2 는 마지막 자식
    expect(visibleNames(nodes)).toEqual(['a', 'a1', 'b']);
    expect(nodes[2]!.nextSibling).toBe(-1);
  });

  it('하위를 가진 폴더를 통째로 지우면 그만큼 줄어든다', () => {
    const { nodes, freedBytes } = removeNode(tree(), 1); // a(600) 전체
    expect(freedBytes).toBe(600);
    expect(nodes[0]!.size).toBe(400);
    expect(visibleNames(nodes)).toEqual(['b']);
  });
});

describe('불변성 — React 가 변화를 알아채야 한다', () => {
  it('원본 배열을 변경하지 않는다', () => {
    const original = tree();
    const snapshot = JSON.stringify(original);

    removeNode(original, 2);

    expect(JSON.stringify(original)).toBe(snapshot);
  });

  it('새 배열을 돌려준다', () => {
    const original = tree();
    const { nodes } = removeNode(original, 2);
    expect(nodes).not.toBe(original);
  });

  it('손대지 않은 노드는 참조를 그대로 재사용한다', () => {
    const original = tree();
    const { nodes } = removeNode(original, 2);
    // b 는 관련이 없으므로 같은 객체여야 한다 (불필요한 재렌더 방지)
    expect(nodes[4]).toBe(original[4]);
  });
});

describe('경계 조건', () => {
  it('루트는 지울 수 없다', () => {
    const { freedBytes } = removeNode(tree(), 0);
    expect(freedBytes).toBe(0);
  });

  it('범위 밖 인덱스는 무시한다', () => {
    expect(removeNode(tree(), 99).freedBytes).toBe(0);
    expect(removeNode(tree(), -1).freedBytes).toBe(0);
  });

  it('크기가 음수로 내려가지 않는다', () => {
    const nodes = tree();
    nodes[0]!.size = 100; // 자식보다 작은 비정상 상태
    const result = removeNode(nodes, 1);
    expect(result.nodes[0]!.size).toBe(0);
  });
});

describe('비율 막대 기준 (FR-014)', () => {
  it('형제 중 최댓값을 돌려준다', () => {
    expect(maxSiblingSize(tree(), 1)).toBe(400); // a1(400) vs a2(200)
    expect(maxSiblingSize(tree(), 0)).toBe(600); // a(600) vs b(400)
  });

  it('자식이 없으면 0 이다', () => {
    expect(maxSiblingSize(tree(), 2)).toBe(0);
  });

  it('삭제 후 기준이 다시 계산된다', () => {
    const { nodes } = removeNode(tree(), 2); // 가장 큰 a1 제거
    expect(maxSiblingSize(nodes, 1)).toBe(200);
  });
});
