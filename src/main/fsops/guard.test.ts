import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDeletable, checkDeletePolicy } from './guard';

/**
 * 보호 관문 검증 (plan §8.2, FR-029, FR-030).
 *
 * 이 파일의 대부분은 **거부 케이스**다. 렌더러의 버튼 비활성화는 UX 일 뿐이고,
 * 실제 안전장치는 여기다. 통과 케이스만 있는 테스트는 이 관문을 검증하지 못한다.
 */

const expectRejected = (path: string, root: string, reason?: string): void => {
  const result = checkDeletePolicy(path, root);
  expect(result.ok, `${path} 는 거부되어야 합니다`).toBe(false);
  if (!result.ok && reason !== undefined) expect(result.reason).toBe(reason);
};

const expectAllowed = (path: string, root: string): void => {
  const result = checkDeletePolicy(path, root);
  expect(result.ok, `${path} 는 허용되어야 합니다`).toBe(true);
};

describe('보호된 경로는 거부한다 (FR-029)', () => {
  it('드라이브 루트', () => {
    expectRejected('C:\\', 'C:\\', 'protected-path');
    expectRejected('D:\\', 'D:\\', 'protected-path');
  });

  it('깊이 1 이하의 최상위 폴더', () => {
    expectRejected('C:\\Users', 'C:\\', 'protected-path');
    expectRejected('C:\\Windows', 'C:\\', 'protected-path');
    expectRejected('C:\\아무거나', 'C:\\', 'protected-path');
  });

  it('운영체제 폴더와 그 하위', () => {
    expectRejected('C:\\Windows\\System32', 'C:\\', 'protected-path');
    expectRejected('C:\\Windows\\System32\\drivers', 'C:\\', 'protected-path');
    expectRejected('C:\\Windows\\WinSxS', 'C:\\', 'protected-path');
  });

  it('프로그램 폴더', () => {
    expectRejected('C:\\Program Files\\SomeApp', 'C:\\', 'protected-path');
    expectRejected('C:\\Program Files (x86)\\SomeApp', 'C:\\', 'protected-path');
  });

  it('사용자 홈 폴더 자체', () => {
    expectRejected('C:\\Users\\user', 'C:\\', 'protected-path');
  });

  it('프로필 설정 폴더', () => {
    expectRejected('C:\\Users\\user\\AppData\\Roaming\\Microsoft', 'C:\\', 'protected-path');
  });
});

describe('검사 대상으로 지정해도 보호가 풀리지 않는다 (FR-030)', () => {
  it('시스템 폴더를 검사 루트로 지정해도 그 하위는 여전히 거부된다', () => {
    // 이것이 이 관문의 존재 이유다. 검사 루트로 골랐다는 사실이
    // 권한 승격으로 이어지면 안 된다.
    const root = 'C:\\Windows\\System32';
    expectRejected('C:\\Windows\\System32\\drivers', root, 'protected-path');
    expectRejected('C:\\Windows\\System32\\config', root, 'protected-path');
  });

  it('C:\\Windows 를 검사 루트로 지정해도 하위가 거부된다', () => {
    expectRejected('C:\\Windows\\System32', 'C:\\Windows', 'protected-path');
  });

  it('사용자 홈을 검사 루트로 지정해도 홈 자체는 거부된다', () => {
    expectRejected('C:\\Users\\user', 'C:\\Users\\user', 'protected-path');
  });

  it('단, 검사 루트가 시스템 폴더여도 재생성 가능 하위는 허용된다', () => {
    // C:\Windows\Temp 는 보호 규칙보다 구체적이므로 지울 수 있어야 한다
    expectAllowed('C:\\Windows\\Temp\\abc', 'C:\\Windows');
  });
});

describe('경로 이탈을 거부한다 (plan §8.2)', () => {
  it('상위 이동으로 검사 루트를 벗어나는 경로', () => {
    expectRejected(
      'C:\\Users\\user\\proj\\..\\..\\..\\Windows\\System32',
      'C:\\Users\\user\\proj',
      'protected-path',
    );
    expectRejected('C:\\Users\\user\\..\\other\\junk', 'C:\\Users\\user', 'outside-session-root');
  });

  it('검사 루트 바깥의 무관한 경로', () => {
    expectRejected('D:\\other\\junk', 'C:\\Users\\user', 'outside-session-root');
  });

  it('이름 접두사가 겹치는 형제 경로', () => {
    // 단순 startsWith 로 검사하면 여기가 뚫린다
    expectRejected('C:\\Users\\userBackup\\junk', 'C:\\Users\\user', 'outside-session-root');
  });

  it('상대 경로', () => {
    expectRejected('..\\..\\Windows', 'C:\\Users\\user', 'not-absolute');
    expectRejected('junk', 'C:\\Users\\user', 'not-absolute');
  });
});

describe('정상 경로는 허용한다', () => {
  it('검사 루트 안의 일반 폴더', () => {
    expectAllowed('C:\\Users\\user\\proj\\node_modules', 'C:\\Users\\user');
    expectAllowed('C:\\Users\\user\\Downloads\\오래된 파일', 'C:\\Users\\user');
  });

  it('검사 루트가 C:\\ 여도 충분히 깊은 일반 경로는 허용된다', () => {
    expectAllowed('C:\\dev\\myproject\\node_modules', 'C:\\');
    expectAllowed('C:\\Users\\user\\Downloads\\big.iso', 'C:\\');
  });

  it('표기가 달라도 판정은 같다', () => {
    expectAllowed('c:/users/user/proj/node_modules/', 'C:\\Users\\user');
  });
});

describe('assertDeletable — 실제 존재 여부까지 확인한다', () => {
  let root: string;
  let existing: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'guard-'));
    existing = join(root, 'child', 'target');
    mkdirSync(existing, { recursive: true });
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('존재하는 경로는 통과한다', () => {
    expect(assertDeletable(existing, root).ok).toBe(true);
  });

  it('존재하지 않는 경로는 거부한다', () => {
    const result = assertDeletable(join(root, 'child', '없는폴더'), root);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('not-found');
  });

  it('존재하더라도 정책에 걸리면 거부한다', () => {
    const result = assertDeletable('C:\\Windows\\System32', 'C:\\');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('protected-path');
  });
});
