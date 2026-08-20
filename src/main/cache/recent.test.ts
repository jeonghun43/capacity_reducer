import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RecentEntry } from '@shared/types';
import { createRecentList, MAX_RECENT } from './recent';

let baseDir: string;

beforeEach(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'recent-'));
});

afterEach(() => {
  rmSync(baseDir, { recursive: true, force: true });
});

const entry = (rootPath: string, scannedAt = 1): RecentEntry => ({
  rootPath,
  label: rootPath,
  kind: 'folder',
  scannedAt,
  totalSize: 100,
  nodeCount: 10,
});

describe('최근 목록 (FR-037)', () => {
  it('처음에는 비어 있다', () => {
    expect(createRecentList(baseDir).all()).toEqual([]);
  });

  it('기록한 순서의 역순(최신순)으로 나온다', () => {
    const list = createRecentList(baseDir);
    list.record(entry('C:\\a'));
    list.record(entry('C:\\b'));
    list.record(entry('C:\\c'));

    expect(list.all().map((e) => e.rootPath)).toEqual(['C:\\c', 'C:\\b', 'C:\\a']);
  });

  it('같은 대상을 다시 검사하면 맨 앞으로 올라가고 중복되지 않는다', () => {
    const list = createRecentList(baseDir);
    list.record(entry('C:\\a', 1));
    list.record(entry('C:\\b', 2));
    list.record(entry('C:\\a', 3));

    const all = list.all();
    expect(all.map((e) => e.rootPath)).toEqual(['C:\\a', 'C:\\b']);
    expect(all[0]!.scannedAt).toBe(3);
  });

  it('경로 표기가 달라도 같은 대상으로 본다', () => {
    const list = createRecentList(baseDir);
    list.record(entry('C:\\Users\\user', 1));
    list.record(entry('c:/users/user/', 2));

    expect(list.all()).toHaveLength(1);
  });

  it('상한을 넘으면 오래된 것부터 버린다', () => {
    const list = createRecentList(baseDir);
    for (let i = 0; i < MAX_RECENT + 5; i++) list.record(entry(`C:\\d${i}`, i));

    const all = list.all();
    expect(all).toHaveLength(MAX_RECENT);
    expect(all[0]!.rootPath).toBe(`C:\\d${MAX_RECENT + 4}`);
    expect(all.some((e) => e.rootPath === 'C:\\d0')).toBe(false);
  });

  it('항목을 지운다', () => {
    const list = createRecentList(baseDir);
    list.record(entry('C:\\a'));
    list.record(entry('C:\\b'));

    list.remove('C:\\a');
    expect(list.all().map((e) => e.rootPath)).toEqual(['C:\\b']);
  });

  it('다시 열어도 유지된다', () => {
    createRecentList(baseDir).record(entry('C:\\a'));
    expect(createRecentList(baseDir).all().map((e) => e.rootPath)).toEqual(['C:\\a']);
  });
});

describe('손상된 목록 처리', () => {
  it('JSON 이 깨졌으면 빈 목록으로 시작한다', () => {
    mkdirSync(baseDir, { recursive: true });
    writeFileSync(join(baseDir, 'index.json'), '{{{ 깨짐', 'utf8');

    // 목록이 깨졌다고 앱이 못 뜨면 안 된다
    expect(createRecentList(baseDir).all()).toEqual([]);
  });

  it('배열이 아니면 빈 목록으로 시작한다', () => {
    mkdirSync(baseDir, { recursive: true });
    writeFileSync(join(baseDir, 'index.json'), '{"a":1}', 'utf8');
    expect(createRecentList(baseDir).all()).toEqual([]);
  });

  it('형식이 어긋난 항목만 걸러낸다', () => {
    mkdirSync(baseDir, { recursive: true });
    writeFileSync(
      join(baseDir, 'index.json'),
      JSON.stringify([entry('C:\\ok'), { 이상한: '항목' }, null]),
      'utf8',
    );

    expect(createRecentList(baseDir).all().map((e) => e.rootPath)).toEqual(['C:\\ok']);
  });
});
