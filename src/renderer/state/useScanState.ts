import { useCallback, useEffect, useRef, useState } from 'react';
import { fromColumns } from '@shared/columnar';
import type { FsNode, RecentEntry, ScanProgress, ScanTarget, TargetError } from '@shared/types';

/**
 * 앱 상태 (T034).
 *
 * 화면은 네 상태 중 하나에 있다.
 *   idle     검사한 적 없음 — 검사 시작 안내
 *   scanning 진행률 화면 (FR-006)
 *   ready    결과 트리 (FR-012)
 *   error    대상이 잘못됨 (FR-003)
 */
export type Phase = 'loading' | 'idle' | 'scanning' | 'ready' | 'error';

export type ScanState = {
  readonly phase: Phase;
  readonly target: ScanTarget | null;
  readonly nodes: FsNode[];
  readonly scannedAt: number | null;
  readonly skippedCount: number;
  readonly progress: ScanProgress | null;
  readonly errorReason: TargetError | null;
  readonly recent: RecentEntry[];
  readonly freedThisSession: number;
};

const ERROR_MESSAGES: Record<TargetError, string> = {
  'not-found': '경로를 찾을 수 없습니다.',
  'not-directory': '폴더가 아닙니다.',
  'not-readable': '읽을 권한이 없습니다.',
  unknown: '알 수 없는 오류가 발생했습니다.',
};

export function errorMessage(reason: TargetError): string {
  return ERROR_MESSAGES[reason];
}

export function useScanState() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [target, setTarget] = useState<ScanTarget | null>(null);
  const [nodes, setNodes] = useState<FsNode[]>([]);
  const [scannedAt, setScannedAt] = useState<number | null>(null);
  const [skippedCount, setSkippedCount] = useState(0);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [errorReason, setErrorReason] = useState<TargetError | null>(null);
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [freedThisSession, setFreed] = useState(0);

  const sessionIdRef = useRef<string | null>(null);

  const refreshRecent = useCallback(async () => {
    setRecent(await window.api.invoke('target:recent'));
  }, []);

  /** 저장된 결과가 있으면 즉시 보여주고, 없으면 검사 시작을 안내한다 (FR-034) */
  const openTarget = useCallback(
    async (next: ScanTarget) => {
      setTarget(next);
      setErrorReason(null);

      const cached = await window.api.invoke('cache:load', { rootPath: next.rootPath });
      if (cached) {
        setNodes(fromColumns(cached.columns));
        setScannedAt(cached.scannedAt);
        setSkippedCount(cached.skippedCount);
        setPhase('ready');
      } else {
        setNodes([]);
        setScannedAt(null);
        setPhase('idle');
      }
    },
    [],
  );

  const startScan = useCallback(async (rootPath: string) => {
    setPhase('scanning');
    setProgress(null);
    setErrorReason(null);

    const response = await window.api.invoke('scan:start', { rootPath });
    if (!response.ok) {
      // FR-003: 검사를 시작하지 않고 사유를 보여준다
      setErrorReason(response.reason);
      setPhase('error');
      return;
    }
    sessionIdRef.current = response.sessionId;
    setTarget(response.target);
  }, []);

  const cancelScan = useCallback(async () => {
    const sessionId = sessionIdRef.current;
    if (sessionId) await window.api.invoke('scan:cancel', { sessionId });
  }, []);

  const addFreed = useCallback((bytes: number) => {
    setFreed((prev) => prev + bytes);
  }, []);

  // 기동: 기본 대상(C:\)으로 들어가고 최근 목록을 읽는다 (FR-001, FR-037)
  useEffect(() => {
    void (async () => {
      const [defaultTarget] = await Promise.all([
        window.api.invoke('target:default'),
        refreshRecent(),
      ]);
      await openTarget(defaultTarget);
    })();
  }, [openTarget, refreshRecent]);

  // 진행률과 결과 구독
  useEffect(() => {
    const offProgress = window.api.on('scan:progress', (payload) => {
      setProgress(payload);
    });

    const offResult = window.api.on('scan:result', (payload) => {
      setNodes(fromColumns(payload.columns));
      setScannedAt(payload.summary.finishedAt);
      setSkippedCount(payload.summary.skippedCount);
      setTarget(payload.summary.target);
      setProgress(null);
      setPhase('ready');
      void refreshRecent();
    });

    return () => {
      offProgress();
      offResult();
    };
  }, [refreshRecent]);

  const state: ScanState = {
    phase,
    target,
    nodes,
    scannedAt,
    skippedCount,
    progress,
    errorReason,
    recent,
    freedThisSession,
  };

  return { state, openTarget, startScan, cancelScan, addFreed, setNodes, refreshRecent };
}
