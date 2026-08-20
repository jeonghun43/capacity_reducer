import { describe, expect, it } from 'vitest';
import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { annotateSafety, isDeletionBlocked, pathOf } from './annotate';

/**
 * 안전 등급 부여 검증 (T026).
 *
 * 실제 파일시스템을 쓰지 않고 합성 트리에 임의의 rootPath 를 주므로
 * `C:\Windows` 같은 경로를 만들지 않고도 판정을 검증할 수 있다.
 */

const node = (name: string, parent: number, flags = NodeFlag.Directory): FsNode => ({
  name,
  size: 0,
  mtimeMs: 0,
  flags,
  parent,
  firstChild: -1,
  nextSibling: -1,
  otherFilesSize: 0,
  otherFilesCount: 0,
});

/** name → 자식 이름 목록 으로 트리를 만든다 */
function buildTree(spec: Record<string, string[]>, rootName: string): FsNode[] {
  const nodes: FsNode[] = [node(rootName, -1)];
  const indexByName = new Map<string, number>([[rootName, 0]]);

  const add = (parentName: string): void => {
    const parentIndex = indexByName.get(parentName)!;
    for (const childName of spec[parentName] ?? []) {
      const index = nodes.length;
      nodes.push(node(childName, parentIndex));
      indexByName.set(childName, index);

      const parent = nodes[parentIndex]!;
      if (parent.firstChild === -1) {
        parent.firstChild = index;
      } else {
        let cursor = parent.firstChild;
        while (nodes[cursor]!.nextSibling !== -1) cursor = nodes[cursor]!.nextSibling;
        nodes[cursor]!.nextSibling = index;
      }
      add(childName);
    }
  };

  add(rootName);
  return nodes;
}

const byName = (nodes: FsNode[], name: string): FsNode => nodes.find((n) => n.name === name)!;

describe('등급 플래그 부여 (FR-023)', () => {
  it('재생성 가능 항목에만 플래그가 붙는다', () => {
    const nodes = buildTree(
      {
        dev: ['proj', 'docs'],
        proj: ['node_modules', 'src'],
        docs: [],
        node_modules: [],
        src: [],
      },
      'dev',
    );

    annotateSafety(nodes, { rootPath: 'C:\\dev' });

    expect(hasFlag(byName(nodes, 'node_modules').flags, NodeFlag.Reclaimable)).toBe(true);
    expect(hasFlag(byName(nodes, 'docs').flags, NodeFlag.Reclaimable)).toBe(false);
    expect(hasFlag(byName(nodes, 'src').flags, NodeFlag.Reclaimable)).toBe(false);
    expect(hasFlag(byName(nodes, 'proj').flags, NodeFlag.Reclaimable)).toBe(false);
  });

  it('보호됨 항목에 플래그가 붙는다', () => {
    const nodes = buildTree({ Windows: ['System32', 'Temp'], System32: [], Temp: [] }, 'Windows');

    annotateSafety(nodes, { rootPath: 'C:\\Windows' });

    expect(hasFlag(byName(nodes, 'System32').flags, NodeFlag.Protected)).toBe(true);
    // Temp 는 Windows 하위지만 더 구체적인 규칙이 이긴다 (plan §7.3)
    expect(hasFlag(byName(nodes, 'Temp').flags, NodeFlag.Reclaimable)).toBe(true);
    expect(hasFlag(byName(nodes, 'Temp').flags, NodeFlag.Protected)).toBe(false);
  });

  it('검사 루트를 시스템 폴더로 잡아도 보호가 유지된다 (FR-030)', () => {
    const nodes = buildTree({ System32: ['drivers'], drivers: [] }, 'System32');

    annotateSafety(nodes, { rootPath: 'C:\\Windows\\System32' });

    expect(hasFlag(nodes[0]!.flags, NodeFlag.Protected)).toBe(true);
    expect(hasFlag(byName(nodes, 'drivers').flags, NodeFlag.Protected)).toBe(true);
  });

  it('깊은 트리에서도 각 노드의 경로가 올바르게 복원된다', () => {
    const nodes = buildTree(
      { a: ['b'], b: ['c'], c: ['node_modules'], node_modules: [] },
      'a',
    );

    annotateSafety(nodes, { rootPath: 'C:\\dev\\a' });
    expect(hasFlag(byName(nodes, 'node_modules').flags, NodeFlag.Reclaimable)).toBe(true);
  });

  it('빈 배열에서 터지지 않는다', () => {
    expect(() => annotateSafety([], { rootPath: 'C:\\dev' })).not.toThrow();
  });
});

describe('pathOf — 인덱스에서 절대 경로 복원', () => {
  it('루트는 rootPath 그대로다', () => {
    const nodes = buildTree({ a: [] }, 'a');
    expect(pathOf(nodes, 0, 'C:\\dev\\a')).toBe('C:\\dev\\a');
  });

  it('하위 경로를 조립한다', () => {
    const nodes = buildTree({ a: ['b'], b: ['c'], c: [] }, 'a');
    const cIndex = nodes.findIndex((n) => n.name === 'c');
    expect(pathOf(nodes, cIndex, 'C:\\dev\\a')).toBe('C:\\dev\\a\\b\\c');
  });
});

describe('isDeletionBlocked (FR-029)', () => {
  it('보호됨 항목은 막는다', () => {
    expect(isDeletionBlocked(node('x', 0, NodeFlag.Directory | NodeFlag.Protected))).toBe(true);
  });

  it('링크는 막는다 (원본을 지울 위험이 있다)', () => {
    expect(isDeletionBlocked(node('x', 0, NodeFlag.Directory | NodeFlag.Link))).toBe(true);
  });

  it('일반 항목은 막지 않는다', () => {
    expect(isDeletionBlocked(node('x', 0, NodeFlag.Directory))).toBe(false);
    expect(isDeletionBlocked(node('x', 0, NodeFlag.Directory | NodeFlag.Reclaimable))).toBe(false);
  });
});
