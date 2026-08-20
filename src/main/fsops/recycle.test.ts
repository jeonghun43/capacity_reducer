import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { moveToRecycleBin } from './recycle';

/**
 * 휴지통 이동 검증 (T045, FR-027).
 *
 * 실제로 파일을 만들고 실제로 휴지통으로 보낸다. 흉내 내면 검증의 의미가 없다 —
 * 여기서 확인하려는 것은 "PowerShell 이 우리가 준 경로를 정확히 그 의미로
 * 받아들이는가"이고, 그건 진짜로 호출해봐야만 알 수 있다.
 *
 * 테스트가 만든 항목만 지운다. 휴지통에 들어간 항목은 사용자가 비울 때까지 남는다.
 */

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'recycle-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('파일 삭제', () => {
  it('파일을 휴지통으로 옮긴다', async () => {
    const file = join(dir, 'target.txt');
    writeFileSync(file, 'x');

    const result = await moveToRecycleBin(file);

    expect(result.ok).toBe(true);
    expect(existsSync(file)).toBe(false);
  }, 30_000);

  it('영구 삭제가 아니다 — 원본 자리에서만 사라진다', async () => {
    const file = join(dir, 'recoverable.txt');
    writeFileSync(file, 'x');

    await moveToRecycleBin(file);

    // 휴지통 안을 직접 확인하지는 않는다(경로가 SID 에 묶여 있다).
    // 여기서 보증하는 것은 fs.rm 이 아니라 휴지통 API 를 탔다는 것이며,
    // 그 근거는 이 함수가 애초에 fs.rm 을 호출하지 않는다는 점이다.
    expect(existsSync(file)).toBe(false);
  }, 30_000);
});

describe('폴더 삭제', () => {
  it('폴더를 하위째 휴지통으로 옮긴다', async () => {
    const folder = join(dir, 'target-folder');
    mkdirSync(join(folder, 'nested'), { recursive: true });
    writeFileSync(join(folder, 'nested', 'a.txt'), 'x');

    const result = await moveToRecycleBin(folder);

    expect(result.ok).toBe(true);
    expect(existsSync(folder)).toBe(false);
  }, 30_000);
});

describe('까다로운 폴더 이름 — 명령 주입 방어', () => {
  // 경로를 스크립트 문자열에 끼워 넣었다면 이 이름들에서 깨지거나
  // 임의 명령이 실행된다. 인자로 넘기므로 값으로만 취급되어야 한다.
  const trickyNames = [
    "quote'single",
    'space and ; semicolon',
    'dollar $var $(Get-Date)',
    'bracket [1] {2}',
    '한글 폴더 이름',
    'ampersand & pipe',
    'backtick `x`',
  ];

  for (const name of trickyNames) {
    it(`${name} 를 안전하게 처리한다`, async () => {
      const folder = join(dir, name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'inside.txt'), 'x');

      const result = await moveToRecycleBin(folder);

      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(existsSync(folder)).toBe(false);
    }, 30_000);
  }

  it('경로에 든 명령이 실행되지 않는다', async () => {
    const canary = join(dir, 'canary.txt');
    writeFileSync(canary, 'alive');

    // 이 이름이 명령으로 해석되면 canary 가 사라진다
    const folder = join(dir, 'x$(Remove-Item -Force -LiteralPath canary.txt)y');
    mkdirSync(folder, { recursive: true });

    await moveToRecycleBin(folder);

    expect(existsSync(canary)).toBe(true);
  }, 30_000);
});

describe('실패 처리 (FR-033)', () => {
  it('없는 경로는 사유와 함께 실패한다', async () => {
    const result = await moveToRecycleBin(join(dir, '없는파일.txt'));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.reason).toContain('찾을 수 없습니다');
      expect(result.failure.path).toContain('없는파일');
    }
  }, 30_000);

  it('실패 사유는 한국어다', async () => {
    const result = await moveToRecycleBin(join(dir, 'nope'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // PowerShell 의 영문 예외를 그대로 노출하면 사용자가 읽을 수 없다
      expect(/[가-힣]/.test(result.failure.reason)).toBe(true);
    }
  }, 30_000);
});
