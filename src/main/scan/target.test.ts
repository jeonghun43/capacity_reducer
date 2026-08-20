import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_TARGET, validateTarget } from './target';
import { createTempTree, type TempTree } from './__fixtures__/tempTree';

let tree: TempTree | null = null;

afterEach(() => {
  tree?.cleanup();
  tree = null;
});

describe('기본 대상 (FR-001)', () => {
  it('앱 기동 시 기본 대상은 C: 드라이브 전체다', () => {
    expect(DEFAULT_TARGET.rootPath).toBe('C:\\');
    expect(DEFAULT_TARGET.kind).toBe('drive');
  });
});

describe('유효한 대상 (FR-002, FR-005)', () => {
  it('존재하는 폴더를 받아들인다', () => {
    tree = createTempTree({ sub: {} });
    const result = validateTarget(tree.path('sub'));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.kind).toBe('folder');
      expect(result.target.label).toBe('sub');
    }
  });

  it('드라이브 루트는 kind 가 drive 다', () => {
    const result = validateTarget('C:\\');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.target.kind).toBe('drive');
  });

  it('C 드라이브 전체도 특별 취급 없이 같은 검증을 통과한다 (FR-004)', () => {
    // 전용 코드 경로가 없다는 것을 확인한다
    const drive = validateTarget('C:\\');
    const folder = validateTarget('C:\\Windows');
    expect(drive.ok).toBe(true);
    expect(folder.ok).toBe(true);
  });

  it('경로 표기가 달라도 같은 대상으로 정규화된다', () => {
    tree = createTempTree({ sub: {} });
    const a = validateTarget(tree.path('sub'));
    const b = validateTarget(tree.path('sub') + '\\');
    const c = validateTarget(tree.path('sub').replace(/\\/g, '/'));

    expect(a.ok && b.ok && c.ok).toBe(true);
    if (a.ok && b.ok && c.ok) {
      expect(b.target.rootPath).toBe(a.target.rootPath);
      expect(c.target.rootPath).toBe(a.target.rootPath);
    }
  });

  it('탐색기에서 복사하며 붙은 따옴표를 벗겨낸다', () => {
    tree = createTempTree({ sub: {} });
    const result = validateTarget(`"${tree.path('sub')}"`);
    expect(result.ok).toBe(true);
  });
});

describe('잘못된 대상은 검사를 시작하지 않는다 (FR-003)', () => {
  it('존재하지 않는 경로', () => {
    const result = validateTarget('C:\\이런폴더는없습니다_12345');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('not-found');
  });

  it('폴더가 아니라 파일', () => {
    tree = createTempTree({});
    const file = join(tree.root, 'a.txt');
    writeFileSync(file, 'x');

    const result = validateTarget(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('not-directory');
  });

  it('상대 경로', () => {
    const result = validateTarget('..\\somewhere');
    expect(result.ok).toBe(false);
  });

  it('빈 문자열과 공백', () => {
    expect(validateTarget('').ok).toBe(false);
    expect(validateTarget('   ').ok).toBe(false);
  });
});

describe('루트 링크 해석 (plan §4)', () => {
  it('링크를 대상으로 지정하면 실제 경로로 해석한다', () => {
    tree = createTempTree({
      real: { inner: {} },
      alias: { junctionTo: 'real' },
    });

    if (!tree.junctionsCreated) expect.fail('junction 을 만들지 못했습니다');

    const result = validateTarget(tree.path('alias'));
    expect(result.ok).toBe(true);
    if (result.ok) {
      // 링크 경로가 아니라 실제 경로가 나와야 한다.
      // 그래야 캐시 키가 실제 위치 기준으로 잡힌다.
      expect(result.target.rootPath.toLowerCase()).toContain('real');
      expect(result.target.rootPath.toLowerCase()).not.toContain('alias');
    }
  });
});
