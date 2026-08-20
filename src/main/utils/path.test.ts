import { describe, expect, it } from 'vitest';
import { cacheKeyFor, escapesRoot, isAncestorOf, normalizePath, pathDepth } from './path';

describe('normalizePath', () => {
  it('드라이브 문자를 대문자로 통일한다', () => {
    expect(normalizePath('c:\\Users\\user')).toBe('C:\\Users\\user');
  });

  it('슬래시를 역슬래시로 바꾼다', () => {
    expect(normalizePath('C:/Users/user')).toBe('C:\\Users\\user');
  });

  it('후행 구분자를 없앤다', () => {
    expect(normalizePath('C:\\Users\\user\\')).toBe('C:\\Users\\user');
  });

  it('드라이브 루트의 후행 구분자는 남긴다', () => {
    expect(normalizePath('C:\\')).toBe('C:\\');
    expect(normalizePath('C:')).toBe('C:\\');
    expect(normalizePath('c:/')).toBe('C:\\');
  });

  it('상위 이동(..)을 정리한다', () => {
    expect(normalizePath('C:\\Users\\user\\..\\other')).toBe('C:\\Users\\other');
    expect(normalizePath('C:\\Users\\.\\user')).toBe('C:\\Users\\user');
  });

  it('중복 구분자를 접는다', () => {
    expect(normalizePath('C:\\\\Users\\\\\\user')).toBe('C:\\Users\\user');
  });

  it('드라이브 문자 외의 대소문자는 보존한다 (표시용)', () => {
    expect(normalizePath('C:\\Users\\MyUser\\Downloads')).toBe('C:\\Users\\MyUser\\Downloads');
  });

  it('UNC 경로를 유지한다', () => {
    expect(normalizePath('\\\\server\\share\\folder')).toBe('\\\\server\\share\\folder');
  });
});

describe('cacheKeyFor — FR-036 (검사 대상별 독립 캐시)', () => {
  it('같은 위치를 가리키는 표기는 같은 키로 수렴한다', () => {
    const variants = [
      'C:\\Users\\user',
      'c:\\users\\user',
      'C:/Users/user/',
      'C:\\Users\\user\\',
      'C:\\Users\\temp\\..\\user',
    ];
    const keys = new Set(variants.map(cacheKeyFor));
    expect(keys.size).toBe(1);
  });

  it('다른 위치는 다른 키가 된다', () => {
    expect(cacheKeyFor('C:\\')).not.toBe(cacheKeyFor('C:\\Users'));
    expect(cacheKeyFor('C:\\Users')).not.toBe(cacheKeyFor('D:\\Users'));
  });

  it('파일명으로 쓸 수 있는 문자만 나온다', () => {
    expect(cacheKeyFor('C:\\Users\\user')).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('pathDepth', () => {
  it('드라이브 루트는 0이다', () => {
    expect(pathDepth('C:\\')).toBe(0);
  });

  it('한 단계씩 늘어난다', () => {
    expect(pathDepth('C:\\Users')).toBe(1);
    expect(pathDepth('C:\\Users\\user')).toBe(2);
    expect(pathDepth('C:\\Users\\user\\Downloads')).toBe(3);
  });

  it('표기가 달라도 같은 깊이가 나온다', () => {
    expect(pathDepth('c:/users/')).toBe(1);
  });
});

describe('isAncestorOf', () => {
  it('상위 경로를 인식한다', () => {
    expect(isAncestorOf('C:\\Users', 'C:\\Users\\user')).toBe(true);
    expect(isAncestorOf('C:\\', 'C:\\Users\\user')).toBe(true);
  });

  it('대소문자를 구분하지 않는다 (Windows 파일시스템)', () => {
    expect(isAncestorOf('c:\\users', 'C:\\Users\\user')).toBe(true);
  });

  it('자기 자신은 상위가 아니다', () => {
    expect(isAncestorOf('C:\\Users', 'C:\\Users')).toBe(false);
  });

  it('이름 접두사가 겹치는 형제를 상위로 오인하지 않는다', () => {
    // 문자열 startsWith 만 쓰면 여기서 틀린다
    expect(isAncestorOf('C:\\Users', 'C:\\UsersData')).toBe(false);
    expect(isAncestorOf('C:\\Program Files', 'C:\\Program Files (x86)\\app')).toBe(false);
  });

  it('다른 드라이브는 무관하다', () => {
    expect(isAncestorOf('C:\\Users', 'D:\\Users\\user')).toBe(false);
  });
});

describe('escapesRoot — 보호 관문의 경로 이탈 검사 (plan §8.2)', () => {
  it('루트 안의 경로는 통과한다', () => {
    expect(escapesRoot('C:\\Users\\user', 'C:\\Users\\user\\Downloads')).toBe(false);
    expect(escapesRoot('C:\\Users\\user', 'C:\\Users\\user')).toBe(false);
  });

  it('상위 이동으로 루트를 벗어나면 잡아낸다', () => {
    expect(escapesRoot('C:\\Users\\user', 'C:\\Users\\user\\..\\other')).toBe(true);
    expect(escapesRoot('C:\\Users\\user', 'C:\\Windows')).toBe(true);
  });

  it('접두사가 겹치는 형제도 이탈로 본다', () => {
    expect(escapesRoot('C:\\Users', 'C:\\UsersData\\x')).toBe(true);
  });
});
