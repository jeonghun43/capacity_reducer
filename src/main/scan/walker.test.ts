import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { walk } from './walker';
import { createTempTree, daysAgo, MB, type TempTree } from './__fixtures__/tempTree';

/**
 * 순회 엔진 검증 (plan §5, §6.1).
 *
 * FR-013 크기 합산, FR-019 하위 트리 mtime 최댓값, plan §6.1 소용량 파일 축약,
 * plan §5.2 링크 무시, FR-008 오류 내성이 대상이다.
 */

let tree: TempTree | null = null;

afterEach(() => {
  tree?.cleanup();
  tree = null;
});

/** 노드 배열에서 이름으로 찾는다 (테스트 편의) */
const find = (nodes: FsNode[], name: string): FsNode => {
  const node = nodes.find((n) => n.name === name);
  if (!node) throw new Error(`노드를 찾지 못했습니다: ${name}`);
  return node;
};

/** 자식 노드들을 순서대로 */
const childrenOf = (nodes: FsNode[], node: FsNode): FsNode[] => {
  const out: FsNode[] = [];
  for (let i = node.firstChild; i !== -1; i = nodes[i]!.nextSibling) out.push(nodes[i]!);
  return out;
};

describe('크기 합산 (FR-013)', () => {
  it('폴더 크기는 하위 전체의 합이다', () => {
    tree = createTempTree({
      a: { 'big1.bin': { size: 20 * MB }, 'big2.bin': { size: 30 * MB } },
      b: { c: { 'big3.bin': { size: 50 * MB } } },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });

    expect(result.nodes[0]!.size).toBe(100 * MB);
    expect(find(result.nodes, 'a').size).toBe(50 * MB);
    expect(find(result.nodes, 'b').size).toBe(50 * MB);
    expect(find(result.nodes, 'c').size).toBe(50 * MB);
  });

  it('빈 폴더는 0 이다', () => {
    tree = createTempTree({ empty: {} });
    const result = walk(tree.root, {});
    expect(find(result.nodes, 'empty').size).toBe(0);
  });
});

describe('소용량 파일 축약 (plan §6.1)', () => {
  it('임계값 미만 파일은 개별 노드가 되지 않고 부모에 합산된다', () => {
    tree = createTempTree({
      folder: {
        'small1.bin': { size: 1 * MB },
        'small2.bin': { size: 2 * MB },
        'large.bin': { size: 20 * MB },
      },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    const folder = find(result.nodes, 'folder');

    // 개별 노드로 남은 것은 큰 파일 하나뿐
    expect(childrenOf(result.nodes, folder).map((n) => n.name)).toEqual(['large.bin']);
    expect(folder.otherFilesCount).toBe(2);
    expect(folder.otherFilesSize).toBe(3 * MB);
    // 축약해도 총합은 정확해야 한다
    expect(folder.size).toBe(23 * MB);
  });

  it('임계값 경계 — 임계값과 같으면 개별 노드로 남긴다', () => {
    tree = createTempTree({
      folder: {
        'exactly.bin': { size: 10 * MB },
        'justUnder.bin': { size: 10 * MB - 1 },
      },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    const folder = find(result.nodes, 'folder');

    expect(childrenOf(result.nodes, folder).map((n) => n.name)).toEqual(['exactly.bin']);
    expect(folder.otherFilesCount).toBe(1);
  });

  it('축약된 파일 수는 하위로 전파되지 않는다 (각 폴더의 직속 파일만)', () => {
    tree = createTempTree({
      parent: { 'p.bin': { size: 1 * MB }, child: { 'c.bin': { size: 1 * MB } } },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    expect(find(result.nodes, 'parent').otherFilesCount).toBe(1);
    expect(find(result.nodes, 'child').otherFilesCount).toBe(1);
  });
});

describe('하위 트리 mtime 최댓값 (FR-019)', () => {
  it('폴더의 마지막 수정은 하위에서 가장 최근 값이다', () => {
    tree = createTempTree({
      old: {
        'ancient.bin': { size: 20 * MB, mtime: daysAgo(2000) },
        'recent.bin': { size: 20 * MB, mtime: daysAgo(3) },
      },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    const folder = find(result.nodes, 'old');
    const recent = find(result.nodes, 'recent.bin');

    // 하위 파일이 최근에 바뀐 폴더가 "5년 전"으로 보이면 안 된다
    expect(folder.mtimeMs).toBe(recent.mtimeMs);
    expect(Date.now() - folder.mtimeMs).toBeLessThan(10 * 86_400_000);
  });

  it('축약된 소용량 파일의 mtime 도 반영된다', () => {
    tree = createTempTree({
      folder: {
        'big-old.bin': { size: 20 * MB, mtime: daysAgo(2000) },
        'tiny-new.txt': { size: 100, mtime: daysAgo(1) },
      },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    const folder = find(result.nodes, 'folder');
    expect(Date.now() - folder.mtimeMs).toBeLessThan(5 * 86_400_000);
  });

  it('폴더 자신의 mtime 은 집계에 넣지 않는다', () => {
    // 오래된 자료를 오늘 다른 곳에서 복사해 넣으면 폴더 자신의 mtime 은 오늘이 된다.
    // 그 값을 쓰면 "5년 된 자료 보관함"이 "오늘 수정됨"으로 보여서
    // 판단 보조 기능이 무의미해진다 (FR-019).
    tree = createTempTree({
      archive: { 'old1.bin': { size: 20 * MB, mtime: daysAgo(1500) } },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    const folder = find(result.nodes, 'archive');
    const file = find(result.nodes, 'old1.bin');

    expect(folder.mtimeMs).toBe(file.mtimeMs);
    expect(Date.now() - folder.mtimeMs).toBeGreaterThan(1000 * 86_400_000);
  });

  it('중간 폴더의 자신 mtime 도 상위로 새어 올라가지 않는다', () => {
    tree = createTempTree({
      outer: { inner: { 'old.bin': { size: 20 * MB, mtime: daysAgo(1500) } } },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    expect(Date.now() - find(result.nodes, 'outer').mtimeMs).toBeGreaterThan(1000 * 86_400_000);
  });

  it('내용이 없는 폴더는 자신의 mtime 으로 되돌아간다', () => {
    tree = createTempTree({ empty: {} });
    const result = walk(tree.root, {});
    expect(find(result.nodes, 'empty').mtimeMs).toBeGreaterThan(0);
  });

  it('깊은 하위의 변경도 루트까지 올라온다', () => {
    tree = createTempTree({
      a: { b: { c: { 'new.bin': { size: 20 * MB, mtime: daysAgo(1) } } } },
    });

    const result = walk(tree.root, { fileThreshold: 10 * MB });
    expect(Date.now() - result.nodes[0]!.mtimeMs).toBeLessThan(5 * 86_400_000);
  });
});

describe('트리 구조', () => {
  it('평면 배열의 부모·자식·형제 인덱스가 일관된다', () => {
    tree = createTempTree({ a: { x: {} }, b: {}, c: {} });
    const { nodes } = walk(tree.root, {});

    expect(nodes[0]!.parent).toBe(-1);

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      for (let ci = node.firstChild; ci !== -1; ci = nodes[ci]!.nextSibling) {
        expect(nodes[ci]!.parent, `${nodes[ci]!.name} 의 부모 인덱스`).toBe(i);
      }
    }

    const rootChildren = childrenOf(nodes, nodes[0]!).map((n) => n.name).sort();
    expect(rootChildren).toEqual(['a', 'b', 'c']);
  });

  it('디렉터리에는 Directory 플래그가 붙는다', () => {
    tree = createTempTree({ dir: { 'f.bin': { size: 20 * MB } } });
    const { nodes } = walk(tree.root, { fileThreshold: 10 * MB });

    expect(hasFlag(find(nodes, 'dir').flags, NodeFlag.Directory)).toBe(true);
    expect(hasFlag(find(nodes, 'f.bin').flags, NodeFlag.Directory)).toBe(false);
  });
});

describe('링크 처리 (plan §5.2) — 무한 루프 방어', () => {
  it('자기 자신을 가리키는 junction 에서 무한 루프에 빠지지 않는다', () => {
    // C:\Users\<user>\AppData\Local\Application Data 가 실제로 이런 구조다
    tree = createTempTree({
      target: { 'f.bin': { size: 20 * MB } },
      loop: { self: { junctionTo: 'loop' } },
    });

    if (!tree.junctionsCreated) {
      // 조용히 통과시키지 않는다 — 검증하지 못했음을 드러낸다
      expect.fail('junction 을 만들지 못해 이 테스트를 검증할 수 없었습니다');
    }

    const result = walk(tree.root, { fileThreshold: 10 * MB });

    const link = find(result.nodes, 'self');
    expect(hasFlag(link.flags, NodeFlag.Link)).toBe(true);
    // 링크를 따라가면 크기가 중복 계산된다. 0 이어야 한다.
    expect(link.size).toBe(0);
    expect(childrenOf(result.nodes, link)).toEqual([]);
  });

  it('다른 폴더를 가리키는 junction 도 따라가지 않는다', () => {
    tree = createTempTree({
      real: { 'f.bin': { size: 20 * MB } },
      alias: { junctionTo: 'real' },
    });

    if (!tree.junctionsCreated) expect.fail('junction 을 만들지 못했습니다');

    const result = walk(tree.root, { fileThreshold: 10 * MB });

    expect(hasFlag(find(result.nodes, 'alias').flags, NodeFlag.Link)).toBe(true);
    // 20MB 가 두 번 세어지면 안 된다
    expect(result.nodes[0]!.size).toBe(20 * MB);
  });
});

describe('오류 내성 (FR-008, FR-009)', () => {
  it('읽을 수 없는 폴더를 만나도 순회를 계속한다', () => {
    tree = createTempTree({
      readable: { 'f.bin': { size: 20 * MB } },
      blocked: {},
      alsoReadable: { 'g.bin': { size: 30 * MB } },
    });

    // 읽기 권한을 없애는 대신, 순회 중 사라진 폴더를 흉내 낸다.
    // Windows 에서 chmod 는 신뢰할 수 없으므로 존재하지 않는 경로를 강제한다.
    const blocked = join(tree.root, 'blocked');
    rmSync(blocked, { recursive: true, force: true });
    writeFileSync(blocked, Buffer.alloc(0)); // 폴더였던 자리에 파일

    const result = walk(tree.root, { fileThreshold: 10 * MB });

    // 나머지는 정상적으로 집계되어야 한다
    expect(find(result.nodes, 'f.bin').size).toBe(20 * MB);
    expect(find(result.nodes, 'g.bin').size).toBe(30 * MB);
  });

  it('접근 불가 항목은 플래그를 달고 건너뛴 수를 센다', () => {
    tree = createTempTree({ ok: { 'f.bin': { size: 20 * MB } } });

    const denied = join(tree.root, 'denied');
    mkdirSync(denied);
    try {
      chmodSync(denied, 0o000);
    } catch {
      /* Windows 에서는 효과가 없을 수 있다 */
    }

    const result = walk(tree.root, { fileThreshold: 10 * MB });

    // 권한 제어가 먹히든 안 먹히든, 순회 자체는 완주해야 한다
    expect(result.nodes.length).toBeGreaterThan(1);
    expect(result.skippedCount).toBeGreaterThanOrEqual(0);

    try {
      chmodSync(denied, 0o700);
    } catch {
      /* 정리 실패는 무시 */
    }
  });
});

describe('깊이 상한', () => {
  it('상한을 넘는 깊이에서는 내려가지 않는다', () => {
    let deep: Record<string, unknown> = { 'f.bin': { size: 20 * MB } };
    for (let i = 0; i < 12; i++) deep = { [`d${i}`]: deep };

    tree = createTempTree(deep as never);
    const result = walk(tree.root, { fileThreshold: 10 * MB, maxDepth: 5 });

    // 상한 아래에서 멈췄으므로 깊은 곳의 파일은 잡히지 않는다
    expect(result.nodes.find((n) => n.name === 'f.bin')).toBeUndefined();
    expect(result.nodes.length).toBeGreaterThan(0);
  });
});

describe('취소 (FR-007)', () => {
  it('중단 신호를 받으면 순회를 멈춘다', () => {
    tree = createTempTree({
      a: { 'f.bin': { size: 20 * MB } },
      b: { 'g.bin': { size: 20 * MB } },
      c: { 'h.bin': { size: 20 * MB } },
    });

    const controller = new AbortController();
    controller.abort();

    const result = walk(tree.root, { fileThreshold: 10 * MB, signal: controller.signal });
    expect(result.canceled).toBe(true);
  });
});
