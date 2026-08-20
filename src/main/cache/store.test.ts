import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NodeFlag, type FsNode, type ScanTarget } from '@shared/types';
import { createCacheStore } from './store';

/**
 * 캐시 저장소 검증 (T027, FR-034~FR-037).
 *
 * 가장 중요한 것은 **대상별 독립 저장**(FR-036)이다. 특정 폴더를 검사했다고
 * 이전의 C 드라이브 전체 결과가 사라지면 사용자는 4분짜리 검사를 다시 해야 한다.
 */

let baseDir: string;

beforeEach(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'cache-'));
});

afterEach(() => {
  rmSync(baseDir, { recursive: true, force: true });
});

const target = (rootPath: string, label: string): ScanTarget => ({
  rootPath,
  label,
  kind: rootPath.length <= 3 ? 'drive' : 'folder',
});

const node = (name: string, size: number, parent = -1): FsNode => ({
  name,
  size,
  mtimeMs: 1_700_000_000_000,
  flags: NodeFlag.Directory,
  parent,
  firstChild: -1,
  nextSibling: -1,
  otherFilesSize: 0,
  otherFilesCount: 0,
});

const sampleNodes = (): FsNode[] => {
  const nodes = [node('C:\\', 1000), node('a', 600, 0), node('b', 400, 0)];
  nodes[0]!.firstChild = 1;
  nodes[1]!.nextSibling = 2;
  nodes[1]!.otherFilesSize = 123;
  nodes[1]!.otherFilesCount = 7;
  return nodes;
};

describe('저장과 복원 (FR-034)', () => {
  it('저장한 그대로 돌아온다', () => {
    const store = createCacheStore(baseDir);
    const nodes = sampleNodes();

    store.save({
      target: target('C:\\', 'C: 드라이브'),
      scannedAt: 1_700_000_000_000,
      totalSize: 1000,
      skippedCount: 3,
      nodes,
    });

    const loaded = store.load('C:\\');
    expect(loaded).not.toBeNull();
    expect(loaded!.nodes).toEqual(nodes);
    expect(loaded!.totalSize).toBe(1000);
    expect(loaded!.skippedCount).toBe(3);
    expect(loaded!.target.label).toBe('C: 드라이브');
  });

  it('검사 시각을 함께 보관한다 (FR-035)', () => {
    const store = createCacheStore(baseDir);
    store.save({
      target: target('C:\\', 'C: 드라이브'),
      scannedAt: 1_699_000_000_000,
      totalSize: 0,
      skippedCount: 0,
      nodes: [node('C:\\', 0)],
    });

    expect(store.load('C:\\')!.scannedAt).toBe(1_699_000_000_000);
  });

  it('캐시가 없으면 null 이다 (오류가 아니다)', () => {
    const store = createCacheStore(baseDir);
    expect(store.load('C:\\없는경로')).toBeNull();
  });

  it('트리 구조(부모·형제 인덱스)가 보존된다', () => {
    const store = createCacheStore(baseDir);
    store.save({
      target: target('C:\\', 'C:'),
      scannedAt: 1,
      totalSize: 1000,
      skippedCount: 0,
      nodes: sampleNodes(),
    });

    const loaded = store.load('C:\\')!;
    expect(loaded.nodes[0]!.firstChild).toBe(1);
    expect(loaded.nodes[1]!.nextSibling).toBe(2);
    expect(loaded.nodes[1]!.parent).toBe(0);
    expect(loaded.nodes[1]!.otherFilesCount).toBe(7);
  });
});

describe('대상별 독립 저장 (FR-036)', () => {
  it('폴더를 검사해도 드라이브 전체 결과가 남아 있다', () => {
    const store = createCacheStore(baseDir);

    store.save({
      target: target('C:\\', 'C: 드라이브'),
      scannedAt: 1,
      totalSize: 999_999,
      skippedCount: 0,
      nodes: [node('C:\\', 999_999)],
    });

    store.save({
      target: target('C:\\Users\\user\\Downloads', 'Downloads'),
      scannedAt: 2,
      totalSize: 111,
      skippedCount: 0,
      nodes: [node('Downloads', 111)],
    });

    // 드라이브 전체 결과가 덮어써지면 사용자는 4분짜리 검사를 다시 해야 한다
    expect(store.load('C:\\')!.totalSize).toBe(999_999);
    expect(store.load('C:\\Users\\user\\Downloads')!.totalSize).toBe(111);
  });

  it('경로 표기가 달라도 같은 캐시를 찾는다', () => {
    const store = createCacheStore(baseDir);
    store.save({
      target: target('C:\\Users\\user', 'user'),
      scannedAt: 1,
      totalSize: 500,
      skippedCount: 0,
      nodes: [node('user', 500)],
    });

    for (const variant of ['c:\\users\\user', 'C:/Users/user/', 'C:\\Users\\user\\']) {
      expect(store.load(variant)?.totalSize, variant).toBe(500);
    }
  });

  it('같은 대상을 다시 검사하면 덮어쓴다', () => {
    const store = createCacheStore(baseDir);
    const t = target('C:\\', 'C:');

    store.save({ target: t, scannedAt: 1, totalSize: 100, skippedCount: 0, nodes: [node('C:\\', 100)] });
    store.save({ target: t, scannedAt: 2, totalSize: 200, skippedCount: 0, nodes: [node('C:\\', 200)] });

    expect(store.load('C:\\')!.totalSize).toBe(200);
    expect(store.load('C:\\')!.scannedAt).toBe(2);
  });
});

describe('깨진 캐시 처리 (plan §9.1)', () => {
  it('스키마 버전이 다르면 무시한다', () => {
    const store = createCacheStore(baseDir);
    const file = store.fileFor('C:\\');
    mkdirSync(join(baseDir, 'scans'), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ schemaVersion: 999, target: target('C:\\', 'C:'), columns: { name: [] } }),
      'utf8',
    );

    // 억지로 읽어 잘못된 숫자를 보여주는 것보다 재검사를 안내하는 편이 낫다
    expect(store.load('C:\\')).toBeNull();
  });

  it('JSON 이 깨졌으면 무시한다', () => {
    const store = createCacheStore(baseDir);
    mkdirSync(join(baseDir, 'scans'), { recursive: true });
    writeFileSync(store.fileFor('C:\\'), '{ 깨진 내용', 'utf8');
    expect(store.load('C:\\')).toBeNull();
  });

  it('형식이 맞지 않으면 무시한다', () => {
    const store = createCacheStore(baseDir);
    mkdirSync(join(baseDir, 'scans'), { recursive: true });
    writeFileSync(store.fileFor('C:\\'), JSON.stringify({ schemaVersion: 1 }), 'utf8');
    expect(store.load('C:\\')).toBeNull();
  });
});

describe('열 지향 직렬화 (plan §9.1)', () => {
  it('필드 이름이 노드마다 반복되지 않는다', () => {
    const store = createCacheStore(baseDir);
    const nodes = Array.from({ length: 200 }, (_, i) => node(`n${i}`, i));

    store.save({
      target: target('C:\\', 'C:'),
      scannedAt: 1,
      totalSize: 0,
      skippedCount: 0,
      nodes,
    });

    const raw = readFileSync(store.fileFor('C:\\'), 'utf8');
    // 객체 배열이었다면 'otherFilesCount' 가 200번 나온다
    const occurrences = raw.split('otherFilesCount').length - 1;
    expect(occurrences).toBe(1);
  });

  it('mtime 을 정수로 줄여 보관한다', () => {
    const store = createCacheStore(baseDir);
    const n = node('x', 0);
    n.mtimeMs = 1_700_000_000_123.456;

    store.save({ target: target('C:\\', 'C:'), scannedAt: 1, totalSize: 0, skippedCount: 0, nodes: [n] });
    expect(store.load('C:\\')!.nodes[0]!.mtimeMs).toBe(1_700_000_000_123);
  });
});

describe('삭제', () => {
  it('캐시를 지운다', () => {
    const store = createCacheStore(baseDir);
    store.save({ target: target('C:\\', 'C:'), scannedAt: 1, totalSize: 5, skippedCount: 0, nodes: [node('C:\\', 5)] });
    expect(store.load('C:\\')).not.toBeNull();

    store.remove('C:\\');
    expect(store.load('C:\\')).toBeNull();
  });

  it('없는 캐시를 지워도 터지지 않는다', () => {
    const store = createCacheStore(baseDir);
    expect(() => store.remove('C:\\없음')).not.toThrow();
  });
});
