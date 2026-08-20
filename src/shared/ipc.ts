import type { ColumnarNodes } from './columnar';
import type {
  DeleteResult,
  RecentEntry,
  ScanProgress,
  ScanSummary,
  ScanTarget,
  TargetError,
} from './types';

/**
 * IPC 계약 (plan §10.2).
 *
 * 렌더러는 파일시스템에 직접 접근하지 않는다. 여기 적힌 채널이
 * 렌더러가 할 수 있는 일의 전부다.
 *
 * 노드 배열은 항상 열 지향(ColumnarNodes)으로 건넨다 — 객체 25만 개를
 * 구조적 복제로 넘기면 렌더러가 눈에 띄게 멈춘다.
 */

// ─────────────────────────────────────────────────────────────
// 요청/응답 타입
// ─────────────────────────────────────────────────────────────

export type ValidateRequest = { readonly path: string };
export type ValidateResponse =
  | { readonly ok: true; readonly target: ScanTarget }
  | { readonly ok: false; readonly reason: TargetError };

export type ScanStartRequest = { readonly rootPath: string };
export type ScanStartResponse =
  | { readonly ok: true; readonly sessionId: string; readonly target: ScanTarget }
  | { readonly ok: false; readonly reason: TargetError };

export type ScanCancelRequest = { readonly sessionId: string };

export type ScanResultEvent = {
  readonly summary: ScanSummary;
  readonly columns: ColumnarNodes;
};

export type CacheLoadRequest = { readonly rootPath: string };
export type CacheLoadResponse = {
  readonly target: ScanTarget;
  readonly scannedAt: number;
  readonly totalSize: number;
  readonly skippedCount: number;
  readonly columns: ColumnarNodes;
} | null;

export type NodeDeleteRequest = { readonly path: string };
export type NodeRevealRequest = { readonly path: string };
export type NodeRescanRequest = { readonly path: string };
export type NodeRescanResponse =
  | { readonly ok: true; readonly columns: ColumnarNodes; readonly scannedAt: number }
  | { readonly ok: false; readonly reason: TargetError };

// ─────────────────────────────────────────────────────────────
// 채널 목록
// ─────────────────────────────────────────────────────────────

/** 요청-응답 채널과 그 시그니처 */
export type InvokeChannels = {
  'target:pickFolder': { request: void; response: ScanTarget | null };
  'target:validate': { request: ValidateRequest; response: ValidateResponse };
  'target:recent': { request: void; response: RecentEntry[] };
  'target:default': { request: void; response: ScanTarget };
  'scan:start': { request: ScanStartRequest; response: ScanStartResponse };
  'scan:cancel': { request: ScanCancelRequest; response: { ok: boolean } };
  'cache:load': { request: CacheLoadRequest; response: CacheLoadResponse };
  'node:delete': { request: NodeDeleteRequest; response: DeleteResult };
  'node:reveal': { request: NodeRevealRequest; response: { ok: boolean } };
  'node:rescan': { request: NodeRescanRequest; response: NodeRescanResponse };
};

/** main → renderer 단방향 이벤트 */
export type EventChannels = {
  'scan:progress': ScanProgress;
  'scan:result': ScanResultEvent;
};

export type InvokeChannel = keyof InvokeChannels;
export type EventChannel = keyof EventChannels;

/**
 * preload 가 노출할 채널 화이트리스트.
 *
 * 여기 없는 채널은 렌더러에서 호출할 수 없다. 새 채널을 추가할 때
 * 이 배열과 위의 타입을 함께 고쳐야 하도록 만들어 둔다.
 */
export const INVOKE_CHANNELS = [
  'target:pickFolder',
  'target:validate',
  'target:recent',
  'target:default',
  'scan:start',
  'scan:cancel',
  'cache:load',
  'node:delete',
  'node:reveal',
  'node:rescan',
] as const satisfies readonly InvokeChannel[];

export const EVENT_CHANNELS = ['scan:progress', 'scan:result'] as const satisfies readonly EventChannel[];
