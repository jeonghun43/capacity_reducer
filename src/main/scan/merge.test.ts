import { describe, expect, it } from 'vitest';
import { NodeFlag, type FsNode } from '@shared/types';
import {
  attachSubtree,
  childIndices,
  detachChild,
  propagateMtime,
  propagateSizeDelta,
} from './merge';

/** 테스트용 노드 생성 */
const node = (name: string, size = 0, parent = -1): FsNode => ({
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

/** 부모·자식 인덱스가 서로 모순되지 않는지 (전체 불변식) */
const assertConsistent = (nodes: FsNode[]): void => {
  for (let i = 0; i < nodes.length; i++) {
    for (const ci of childIndices(nodes, i)) {
      expect(nodes[ci]!.parent, `${nodes[ci]!.name} 의 parent`).toBe(i);
    }
  }
};

describe('attachSubtree — 워커 결과 합치기', () => {
  it('서브트리 전체의 인덱스를 밀어서 붙인다', () => {
    const master = [node('root')];

    // 워커가 돌려준, 자체 인덱스 0~2 인 서브트리
    const sub = [node('a', 300), node('b', 100, 0), node('c', 200, 0)];
    sub[0]!.firstChild = 1;
    sub[1]!.nextSibling = 2;

    const rootIndex = attachSubtree(master, 0, sub);

    expect(rootIndex).toBe(1);
    expect(master).toHaveLength(4);
    assertConsistent(master);

    expect(master[1]!.name).toBe('a');
    expect(master[1]!.parent).toBe(0);
    expect(childIndices(master, 1).map((i) => master[i]!.name)).toEqual(['b', 'c']);
  });

  it('여러 서브트리를 차례로 붙여도 인덱스가 어긋나지 않는다', () => {
    const master = [node('root')];

    const makeSub = (label: string): FsNode[] => {
      const s = [node(label), node(`${label}-child`, 50, 0)];
      s[0]!.firstChild = 1;
      return s;
    };

    attachSubtree(master, 0, makeSub('x'));
    attachSubtree(master, 0, makeSub('y'));
    attachSubtree(master, 0, makeSub('z'));

    assertConsistent(master);
    expect(childIndices(master, 0).map((i) => master[i]!.name)).toEqual(['x', 'y', 'z']);

    // 각 서브트리의 자식이 제 부모에게 붙어 있어야 한다
    for (const label of ['x', 'y', 'z']) {
      const parentIndex = master.findIndex((n) => n.name === label);
      expect(childIndices(master, parentIndex).map((i) => master[i]!.name)).toEqual([
        `${label}-child`,
      ]);
    }
  });

  it('빈 서브트리는 아무것도 바꾸지 않는다', () => {
    const master = [node('root')];
    expect(attachSubtree(master, 0, [])).toBe(-1);
    expect(master).toHaveLength(1);
  });

  it('서브트리 루트의 원래 형제 링크를 끌고 오지 않는다', () => {
    const master = [node('root'), node('existing', 0, 0)];
    master[0]!.firstChild = 1;

    const sub = [node('new')];
    sub[0]!.nextSibling = 99; // 워커 쪽 배열에서의 잔재

    attachSubtree(master, 0, sub);
    assertConsistent(master);
    expect(childIndices(master, 0).map((i) => master[i]!.name)).toEqual(['existing', 'new']);
  });
});

describe('detachChild — 삭제 시 트리에서 떼어내기 (FR-031)', () => {
  it('첫 자식을 떼어낸다', () => {
    const nodes = [node('root'), node('a', 0, 0), node('b', 0, 0)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.nextSibling = 2;

    detachChild(nodes, 1);
    expect(childIndices(nodes, 0).map((i) => nodes[i]!.name)).toEqual(['b']);
  });

  it('가운데 자식을 떼어낸다', () => {
    const nodes = [node('root'), node('a', 0, 0), node('b', 0, 0), node('c', 0, 0)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.nextSibling = 2;
    nodes[2]!.nextSibling = 3;

    detachChild(nodes, 2);
    expect(childIndices(nodes, 0).map((i) => nodes[i]!.name)).toEqual(['a', 'c']);
  });

  it('마지막 자식을 떼어낸다', () => {
    const nodes = [node('root'), node('a', 0, 0), node('b', 0, 0)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.nextSibling = 2;

    detachChild(nodes, 2);
    expect(childIndices(nodes, 0).map((i) => nodes[i]!.name)).toEqual(['a']);
  });
});

describe('propagateSizeDelta — 삭제 후 조상 크기 갱신 (FR-031)', () => {
  it('조상 경로만 따라가며 감산한다', () => {
    // root(1000) → a(600) → b(400) → leaf(400)
    const nodes = [node('root', 1000), node('a', 600, 0), node('b', 400, 1), node('leaf', 400, 2)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.firstChild = 2;
    nodes[2]!.firstChild = 3;

    propagateSizeDelta(nodes, 3, -400);

    expect(nodes[2]!.size).toBe(0);
    expect(nodes[1]!.size).toBe(200);
    expect(nodes[0]!.size).toBe(600);
    // 삭제된 노드 자신은 건드리지 않는다 (호출자가 떼어낸다)
    expect(nodes[3]!.size).toBe(400);
  });

  it('형제는 건드리지 않는다', () => {
    const nodes = [node('root', 1000), node('a', 600, 0), node('sibling', 400, 0)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.nextSibling = 2;

    propagateSizeDelta(nodes, 1, -600);
    expect(nodes[2]!.size).toBe(400);
    expect(nodes[0]!.size).toBe(400);
  });

  it('음수 크기로 내려가지 않는다', () => {
    const nodes = [node('root', 100), node('a', 500, 0)];
    nodes[0]!.firstChild = 1;

    propagateSizeDelta(nodes, 1, -500);
    expect(nodes[0]!.size).toBe(0);
  });
});

describe('propagateMtime (FR-019)', () => {
  it('더 최근 값이면 위로 올린다', () => {
    const nodes = [node('root'), node('a', 0, 0), node('b', 0, 1)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.firstChild = 2;

    propagateMtime(nodes, 2, 9999);
    expect(nodes[1]!.mtimeMs).toBe(9999);
    expect(nodes[0]!.mtimeMs).toBe(9999);
  });

  it('이미 더 최근이면 거기서 멈춘다', () => {
    const nodes = [node('root'), node('a', 0, 0), node('b', 0, 1)];
    nodes[0]!.firstChild = 1;
    nodes[1]!.firstChild = 2;
    nodes[1]!.mtimeMs = 50_000;
    nodes[0]!.mtimeMs = 50_000;

    propagateMtime(nodes, 2, 9999);
    expect(nodes[1]!.mtimeMs).toBe(50_000);
    expect(nodes[0]!.mtimeMs).toBe(50_000);
  });
});
