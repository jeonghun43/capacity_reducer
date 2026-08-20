import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { DeleteFailure } from '@shared/types';

const run = promisify(execFile);

/**
 * 휴지통으로 이동 (T045, FR-027).
 *
 * `fs.rm` 을 쓰지 않는다 — 그것은 영구 삭제이고 복구가 불가능하다.
 * FR-027 은 삭제가 **항상 휴지통을 거칠 것**을 요구한다. 사용자가 실수해도
 * 되돌릴 수 있어야 이 도구를 믿고 쓸 수 있다.
 *
 * 네이티브 애드온이나 서드파티 패키지 대신 PowerShell 을 통해 Windows 정식
 * 휴지통 API(Microsoft.VisualBasic.FileIO.FileSystem)를 호출한다. 의존성이
 * 늘지 않고, 삭제라는 가장 위험한 동작을 우리가 직접 통제할 수 있다.
 */

export type RecycleOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: DeleteFailure };

/**
 * PowerShell 스크립트.
 *
 * 경로를 **환경 변수로 넘긴다.** 스크립트 문자열에 끼워 넣으면 폴더 이름에 든
 * 따옴표나 `$(...)` 때문에 명령이 깨지거나 임의 코드가 실행된다.
 *
 * `param()` + 인자 방식은 `-Command` 에서는 동작하지 않는다 —
 * 파라미터 바인딩은 `-File script.ps1` 에서만 이뤄지고, `-Command` 로 준
 * 문자열 뒤의 인자는 바인딩되지 않는다. 임시 .ps1 파일을 만드는 대신
 * 환경 변수를 쓰면 파일도 인용도 필요 없다.
 *
 * 스크립트 본문은 우리가 통제하는 상수이므로 여기에는 주입 여지가 없다.
 */
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$t = $env:RC_TARGET',
  "if (Test-Path -LiteralPath $t -PathType Container) {",
  "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($t, 'OnlyErrorDialogs', 'SendToRecycleBin')",
  '} elseif (Test-Path -LiteralPath $t) {',
  "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($t, 'OnlyErrorDialogs', 'SendToRecycleBin')",
  '} else {',
  "  Write-Error 'RC_NOT_FOUND'",
  '}',
].join('\n');

/** PowerShell 오류 문구를 사용자가 읽을 수 있는 한국어로 */
function toKoreanReason(raw: string): string {
  const text = raw.toLowerCase();
  if (text.includes('rc_not_found')) return '경로를 찾을 수 없습니다.';
  if (text.includes('being used') || text.includes('access') || text.includes('denied')) {
    return '다른 프로그램이 사용 중이거나 권한이 없습니다.';
  }
  if (text.includes('too long')) return '경로가 너무 깁니다.';
  return '삭제하지 못했습니다.';
}

/**
 * 한 항목을 휴지통으로 옮긴다.
 *
 * 호출 전에 반드시 `assertDeletable` 관문을 통과시켜야 한다 (plan 8.2절).
 * 이 함수는 경로를 검증하지 않는다 — 검증은 관문의 책임이고, 여기서 또
 * 판단하면 두 곳의 규칙이 어긋날 때 어느 쪽이 옳은지 알 수 없게 된다.
 */
export async function moveToRecycleBin(targetPath: string): Promise<RecycleOutcome> {
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      windowsHide: true,
      maxBuffer: 1024 * 1024,
      // 경로는 여기로만 전달된다. 명령줄에는 절대 등장하지 않는다.
      env: { ...process.env, RC_TARGET: targetPath },
    });
    return { ok: true };
  } catch (error) {
    const raw =
      error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
        ? error.stderr
        : error instanceof Error
          ? error.message
          : String(error);

    return { ok: false, failure: { path: targetPath, reason: toKoreanReason(raw) } };
  }
}

/**
 * 삭제 전 크기를 확인한다.
 *
 * 화면에 표시된 크기는 검사 시점의 값이라 그동안 달라졌을 수 있다.
 * 확보한 용량을 정직하게 세려면 지우기 직전 값을 봐야 한다.
 * 폴더는 하위를 다시 세는 비용이 크므로 호출자가 트리의 값을 쓴다.
 */
export function currentSizeOf(targetPath: string): number | null {
  try {
    const stats = statSync(targetPath);
    return stats.isFile() ? stats.size : null;
  } catch {
    return null;
  }
}
