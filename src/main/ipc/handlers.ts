import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { toColumns } from '@shared/columnar';
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type InvokeChannel,
  type InvokeChannels,
} from '@shared/ipc';
import type {
  CacheLoadRequest,
  CacheLoadResponse,
  NodeRevealRequest,
  ScanCancelRequest,
  ScanStartRequest,
  ScanStartResponse,
  ValidateRequest,
  ValidateResponse,
} from '@shared/ipc';
import { toRecentEntry } from '../cache/recent';
import { handleDelete, handleRescan } from './deleteHandlers';
import { startScan } from '../scan/orchestrator';
import { DEFAULT_TARGET, validateTarget } from '../scan/target';
import { getState } from '../session';
import { displayName, normalizePath } from '../utils/path';

/**
 * IPC 핸들러 등록 (T030~T033, plan §10.2).
 *
 * 모든 파일시스템 작업이 여기를 거친다. 렌더러가 보낸 값은 신뢰하지 않고
 * 매번 다시 검증한다 — 특히 삭제 경로(T046, plan §8.2).
 */

export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  const send = <T>(channel: (typeof EVENT_CHANNELS)[number], payload: T): void => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  // ── 검사 대상 ────────────────────────────────────────────────

  handle('target:default', () => DEFAULT_TARGET);

  handle('target:pickFolder', async () => {
    const win = getWindow();
    if (!win) return null;

    const result = await dialog.showOpenDialog(win, {
      title: '검사할 폴더 선택',
      properties: ['openDirectory'],
      buttonLabel: '이 폴더 검사',
    });

    const picked = result.filePaths[0];
    if (result.canceled || picked === undefined) return null;

    // 대화상자가 고른 경로도 그대로 믿지 않고 같은 검증을 태운다
    const validation = validateTarget(picked);
    return validation.ok ? validation.target : null;
  });

  handle('target:validate', (request: ValidateRequest): ValidateResponse => {
    const validation = validateTarget(request.path);
    return validation.ok
      ? { ok: true, target: validation.target }
      : { ok: false, reason: validation.reason };
  });

  handle('target:recent', () => getState().recent.all());

  // ── 검사 실행 ────────────────────────────────────────────────

  handle('scan:start', (request: ScanStartRequest): ScanStartResponse => {
    const state = getState();

    const validation = validateTarget(request.rootPath);
    if (!validation.ok) {
      // FR-003: 검사를 시작하지 않고 사유를 돌려준다
      return { ok: false, reason: validation.reason };
    }

    // 이전 검사가 아직 돌고 있으면 중단시킨다. 두 검사가 동시에 돌면
    // 진행률이 뒤섞이고 캐시 쓰기가 충돌한다.
    state.running?.cancel();

    const target = validation.target;
    // 진행률 페이로드에 sessionId 가 이미 들어 있다. run.sessionId 를 참조하면
    // startScan 이 반환하기 전에 첫 진행률이 발생하면서 초기화 전 접근으로 터진다.
    const run = startScan(target, {
      onProgress: (progress) => send('scan:progress', progress),
    });

    state.running = run;

    void run.result
      .then((outcome) => {
        const scannedAt = Date.now();

        state.current = {
          sessionId: run.sessionId,
          target,
          nodes: outcome.nodes,
          scannedAt,
          totalSize: outcome.summary.totalSize,
          skippedCount: outcome.summary.skippedCount,
        };
        state.running = null;

        // 취소된 결과는 불완전하므로 캐시에 넣지 않는다.
        // 다음 실행에서 반쪽짜리 숫자를 사실처럼 보여주면 안 된다.
        if (!outcome.summary.canceled) {
          state.cache.save({
            target,
            scannedAt,
            totalSize: outcome.summary.totalSize,
            skippedCount: outcome.summary.skippedCount,
            nodes: outcome.nodes,
          });
          state.recent.record(
            toRecentEntry(target, scannedAt, outcome.summary.totalSize, outcome.nodes.length),
          );
        }

        send('scan:result', {
          summary: outcome.summary,
          columns: toColumns(outcome.nodes),
        });
      })
      .catch((error: unknown) => {
        state.running = null;
        // 검사가 통째로 실패했다 — 렌더러가 영원히 진행률 화면에 머물지 않도록
        // 빈 결과라도 반드시 보낸다.
        send('scan:result', {
          summary: {
            sessionId: run.sessionId,
            target,
            startedAt: Date.now(),
            finishedAt: Date.now(),
            totalSize: 0,
            nodeCount: 0,
            skippedCount: 1,
            canceled: true,
          },
          columns: toColumns([]),
        });
        console.error('검사 실패:', error);
      });

    return { ok: true, sessionId: run.sessionId, target };
  });

  handle('scan:cancel', (request: ScanCancelRequest) => {
    const state = getState();
    if (state.running && state.running.sessionId === request.sessionId) {
      state.running.cancel();
      return { ok: true };
    }
    return { ok: false };
  });

  // ── 캐시 ─────────────────────────────────────────────────────

  handle('cache:load', (request: CacheLoadRequest): CacheLoadResponse => {
    const state = getState();
    const cached = state.cache.load(request.rootPath);
    if (!cached) return null;

    // 캐시에서 되살린 결과도 현재 세션이 된다. 그래야 삭제 관문이
    // "이 경로가 지금 보고 있는 루트 안인가"를 판단할 수 있다.
    state.current = {
      sessionId: `cache:${normalizePath(request.rootPath)}`,
      target: cached.target,
      nodes: cached.nodes,
      scannedAt: cached.scannedAt,
      totalSize: cached.totalSize,
      skippedCount: cached.skippedCount,
    };

    return {
      target: cached.target,
      scannedAt: cached.scannedAt,
      totalSize: cached.totalSize,
      skippedCount: cached.skippedCount,
      columns: toColumns(cached.nodes),
    };
  });

  // ── 항목 동작 ────────────────────────────────────────────────

  // 삭제와 부분 재검사는 deleteHandlers 에 있다. 관문 통과가 이 두 채널의
  // 전부라고 해도 될 만큼 중요해서 따로 떼어 두었다 (plan 8.2절).
  handle('node:delete', (request) => handleDelete(getState(), request));
  handle('node:rescan', (request) => handleRescan(getState(), request));

  handle('node:reveal', (request: NodeRevealRequest) => {
    // shell.showItemInFolder 를 쓴다. explorer.exe 를 직접 호출하면
    // 경로에 든 특수문자로 명령이 깨지거나 주입될 여지가 생긴다.
    shell.showItemInFolder(normalizePath(request.path));
    return { ok: true };
  });
}

/**
 * 채널 하나를 등록한다.
 *
 * 요청·응답 타입이 @shared/ipc 의 계약에 묶여 있어서, 핸들러가 계약과 다른
 * 모양을 돌려주면 컴파일에서 걸린다. 화이트리스트에 없는 채널도 여기서 막는다.
 */
function handle<C extends InvokeChannel>(
  channel: C,
  listener: (
    request: InvokeChannels[C]['request'],
  ) => InvokeChannels[C]['response'] | Promise<InvokeChannels[C]['response']>,
): void {
  if (!(INVOKE_CHANNELS as readonly string[]).includes(channel)) {
    throw new Error(`화이트리스트에 없는 채널입니다: ${channel}`);
  }
  ipcMain.handle(channel, (_event, request: unknown) =>
    listener(request as InvokeChannels[C]['request']),
  );
}
