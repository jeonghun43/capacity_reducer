import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { startScan } from './orchestrator';
import { validateTarget } from './target';
import { createTempTree, daysAgo, MB, type TempTree } from './__fixtures__/tempTree';
import { buildTestWorker, cleanupTestWorker } from './__fixtures__/buildWorker';

/**
 * 오케스트레이터 검증 (T024).
 *
 * 실제 worker_threads 를 띄운다. 워커 결과를 합치는 인덱스 재배치가
 * 여기서 처음으로 실제 데이터를 만나므로, 흉내로는 검증이 되지 않는다.
 *
 * 워커 파일은 빌드 산출물(out/main/worker.js)이 필요하므로, 없으면
 * 단일 워커 대신 스레드를 쓰지 않는 경로가 아니라 명시적으로 실패한다.
 */

let tree: TempTree | null = null;
let workerPath = '';

beforeAll(() => {
  workerPath = buildTestWorker();
}, 60_000);

afterAll(() => {
  cleanupTestWorker();
});

afterEach(() => {
  tree?.cleanup();
  tree = null;
});

const find = (nodes: FsNode[], name: string): FsNode => {
  const node = nodes.find((n) => n.name === name);
  if (!node) throw new Error(`노드를 찾지 못했습니다: ${name}`);
  return node;
};

const children = (nodes: FsNode[], node: FsNode): FsNode[] => {
  const out: FsNode[] = [];
  for (let i = node.firstChild; i !== -1; i = nodes[i]!.nextSibling) out.push(nodes[i]!);
  return out;
};

const scan = async (root: string, workerCount = 2) => {
  const validation = validateTarget(root);
  if (!validation.ok) throw new Error(`대상 검증 실패: ${validation.reason}`);
  const run = startScan(validation.target, { fileThreshold: 10 * MB, workerCount, workerPath });
  return run.result;
};

describe('전체 검사 흐름', () => {
  it('여러 하위 트리를 워커로 나눠 처리하고 합친다', async () => {
    tree = createTempTree({
      alpha: { 'a.bin': { size: 20 * MB } },
      beta: { deep: { 'b.bin': { size: 30 * MB } } },
      gamma: { 'c.bin': { size: 50 * MB } },
      'root-level.bin': { size: 15 * MB },
    });

    const { nodes, summary } = await scan(tree.root);

    // 루트 크기 = 하위 전체 + 루트 직속 파일
    expect(summary.totalSize).toBe(115 * MB);
    expect(nodes[0]!.size).toBe(115 * MB);

    const names = children(nodes, nodes[0]!).map((n) => n.name).sort();
    expect(names).toEqual(['alpha', 'beta', 'gamma', 'root-level.bin']);

    expect(find(nodes, 'alpha').size).toBe(20 * MB);
    expect(find(nodes, 'beta').size).toBe(30 * MB);
    expect(find(nodes, 'gamma').size).toBe(50 * MB);
  });

  it('합쳐진 트리의 부모·자식 인덱스가 일관된다', async () => {
    tree = createTempTree({
      a: { x: { 'f.bin': { size: 20 * MB } }, y: {} },
      b: { z: { 'g.bin': { size: 20 * MB } } },
    });

    const { nodes } = await scan(tree.root);

    for (let i = 0; i < nodes.length; i++) {
      for (let ci = nodes[i]!.firstChild; ci !== -1; ci = nodes[ci]!.nextSibling) {
        expect(nodes[ci]!.parent, `${nodes[ci]!.name} 의 부모`).toBe(i);
      }
    }
    // 루트를 제외한 모든 노드는 부모가 있어야 한다 (고아 없음)
    for (let i = 1; i < nodes.length; i++) {
      expect(nodes[i]!.parent).toBeGreaterThanOrEqual(0);
    }
  });

  it('깊은 하위의 최근 수정이 루트까지 올라온다 (FR-019)', async () => {
    tree = createTempTree({
      archive: { old: { 'ancient.bin': { size: 20 * MB, mtime: daysAgo(1500) } } },
      active: { 'recent.bin': { size: 20 * MB, mtime: daysAgo(2) } },
    });

    const { nodes } = await scan(tree.root);

    expect(Date.now() - nodes[0]!.mtimeMs).toBeLessThan(10 * 86_400_000);
    // 오래된 쪽은 오래된 채로 남아야 한다 — 이게 판단 보조의 핵심이다
    expect(Date.now() - find(nodes, 'archive').mtimeMs).toBeGreaterThan(1000 * 86_400_000);
  });

  it('빈 폴더만 있어도 터지지 않는다', async () => {
    tree = createTempTree({ empty1: {}, empty2: {} });
    const { summary } = await scan(tree.root);
    expect(summary.totalSize).toBe(0);
  });

  it('루트에 아무것도 없어도 터지지 않는다', async () => {
    tree = createTempTree({});
    const { nodes, summary } = await scan(tree.root);
    expect(nodes).toHaveLength(1);
    expect(summary.totalSize).toBe(0);
  });
});

describe('안전 등급 부여 (T026, FR-023)', () => {
  it('node_modules 에 재생성 가능 플래그가 붙는다', async () => {
    tree = createTempTree({
      proj: { node_modules: { 'lib.bin': { size: 20 * MB } } },
      docs: { 'report.bin': { size: 20 * MB } },
    });

    const { nodes } = await scan(tree.root);

    expect(hasFlag(find(nodes, 'node_modules').flags, NodeFlag.Reclaimable)).toBe(true);

    // 부정 케이스는 여기서 검증하지 않는다. 임시 디렉터리는
    // %TEMP% = C:\Users\<user>\AppData\Local\Temp 안에 만들어지고,
    // 그 경로 전체가 규칙상 "재생성 가능"이다 — 규칙이 옳게 동작한 결과다.
    // 경로를 통제할 수 있는 annotate.test.ts 에서 부정 케이스를 다룬다.
  });
});

describe('취소 (FR-007)', () => {
  it('취소하면 canceled 로 끝나고 프로세스가 멈추지 않는다', async () => {
    tree = createTempTree({
      a: { 'f.bin': { size: 20 * MB } },
      b: { 'g.bin': { size: 20 * MB } },
    });

    const validation = validateTarget(tree.root);
    if (!validation.ok) throw new Error('대상 검증 실패');

    const run = startScan(validation.target, { fileThreshold: 10 * MB, workerCount: 2, workerPath });
    run.cancel();

    const { summary } = await run.result;
    expect(summary.canceled).toBe(true);
    // 취소해도 결과 구조는 온전해야 한다
    expect(summary.sessionId).toBeTruthy();
  });
});

describe('진행률 (FR-006)', () => {
  it('진행 상황을 보고한다', async () => {
    tree = createTempTree({
      a: { 'f.bin': { size: 20 * MB } },
      b: { 'g.bin': { size: 20 * MB } },
    });

    const validation = validateTarget(tree.root);
    if (!validation.ok) throw new Error('대상 검증 실패');

    const seen: string[] = [];
    const run = startScan(validation.target, {
      fileThreshold: 10 * MB,
      workerCount: 2,
      workerPath,
      onProgress: (p) => seen.push(p.currentPath),
    });

    await run.result;
    expect(seen.length).toBeGreaterThan(0);
  });

  it('진행률 페이로드에 sessionId 가 들어 있다', async () => {
    // startScan 은 **반환하기 전에** 첫 진행률을 발생시킨다. 그래서 호출자가
    // 콜백 안에서 반환값(run.sessionId)을 참조하면 초기화 전 접근으로 터진다.
    // 실제로 이 실수 때문에 앱의 모든 검사가 조용히 실패했었다.
    tree = createTempTree({ a: { 'f.bin': { size: 20 * MB } } });

    const validation = validateTarget(tree.root);
    if (!validation.ok) throw new Error('대상 검증 실패');

    const ids: string[] = [];
    const run = startScan(validation.target, {
      fileThreshold: 10 * MB,
      workerCount: 2,
      workerPath,
      onProgress: (p) => ids.push(p.sessionId),
    });

    await run.result;

    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids)).toEqual(new Set([run.sessionId]));
  });
});
