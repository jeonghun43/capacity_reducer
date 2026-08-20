import { useCallback, useMemo, useState } from 'react';
import type { DeleteResult, FsNode } from '@shared/types';
import { ko } from './i18n/ko';
import { DeleteDialog, DeleteResultNote } from './components/DeleteDialog';
import { Filters } from './components/Filters';
import { LimitationsNote } from './components/LimitationsNote';
import { NodeContextMenu } from './components/NodeContextMenu';
import { NodeTree, isDeletionBlocked } from './components/NodeTree';
import { ScanProgress, SkippedNote } from './components/ScanProgress';
import { TargetBar } from './components/TargetBar';
import { NO_FILTER, type FilterConfig } from './tree/filter';
import { removeNode } from './tree/mutate';
import { DEFAULT_SORT, type SortConfig } from './tree/sort';
import { errorMessage, useScanState } from './state/useScanState';
import { formatSize } from './utils/format';

/**
 * 앱 셸.
 *
 * 사용자의 원래 루프(폴더마다 Alt+Enter → 크기 확인 → 판단 → 삭제)를
 * 한 화면으로 압축한 것이 전체 구조다.
 */
export function App(): React.JSX.Element {
  const { state, openTarget, startScan, cancelScan, addFreed, setNodes, refreshRecent } =
    useScanState();

  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [sort, setSort] = useState<SortConfig>(DEFAULT_SORT);
  const [filter, setFilter] = useState<FilterConfig>(NO_FILTER);
  const [selected, setSelected] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [lastResult, setLastResult] = useState<DeleteResult | null>(null);

  const { nodes, target, phase } = state;

  /** 노드 인덱스로부터 실제 경로를 만든다 (main 이 다시 검증한다) */
  const pathOf = useCallback(
    (index: number): string => {
      if (!target) return '';
      const segments: string[] = [];
      let cursor = index;
      while (cursor > 0) {
        segments.push(nodes[cursor]!.name);
        cursor = nodes[cursor]!.parent;
      }
      segments.reverse();
      const root = target.rootPath.endsWith('\\') ? target.rootPath : `${target.rootPath}\\`;
      return segments.length === 0 ? target.rootPath : root + segments.join('\\');
    },
    [nodes, target],
  );

  const openPath = useCallback(
    async (path: string) => {
      const validation = await window.api.invoke('target:validate', { path });
      if (!validation.ok) {
        setLastResult({
          ok: false,
          freedBytes: 0,
          failures: [{ path, reason: errorMessage(validation.reason) }],
        });
        return;
      }
      setExpanded(new Set());
      setSelected(null);
      await openTarget(validation.target);
    },
    [openTarget],
  );

  const pickFolder = useCallback(async () => {
    const picked = await window.api.invoke('target:pickFolder');
    if (!picked) return;
    setExpanded(new Set());
    setSelected(null);
    await openTarget(picked);
  }, [openTarget]);

  const confirmDelete = useCallback(async () => {
    if (pendingDelete === null) return;
    const index = pendingDelete;
    const path = pathOf(index);

    setDeleting(true);
    const result = await window.api.invoke('node:delete', { path });
    setDeleting(false);
    setPendingDelete(null);
    setLastResult(result);

    if (result.ok) {
      // main 이 이미 자기 트리를 갱신했다. 렌더러도 같은 연산을 해서
      // 다시 받아오지 않고 즉시 반영한다 (FR-031).
      const { nodes: next } = removeNode(nodes, index);
      setNodes(next);
      addFreed(result.freedBytes);
      setSelected(null);
    }
  }, [pendingDelete, pathOf, nodes, setNodes, addFreed]);

  const rescanHere = useCallback(
    async (index: number) => {
      const path = pathOf(index);
      const response = await window.api.invoke('node:rescan', { path });
      if (!response.ok) {
        setLastResult({
          ok: false,
          freedBytes: 0,
          failures: [{ path, reason: errorMessage(response.reason) }],
        });
        return;
      }
      const { fromColumns } = await import('@shared/columnar');
      setNodes(fromColumns(response.columns));
      void refreshRecent();
    },
    [pathOf, setNodes, refreshRecent],
  );

  const menuNode: FsNode | null = menu ? (nodes[menu.index] ?? null) : null;
  const deleteNode: FsNode | null = pendingDelete !== null ? (nodes[pendingDelete] ?? null) : null;

  const totalLabel = useMemo(
    () => (nodes.length > 0 ? formatSize(nodes[0]!.size) : '—'),
    [nodes],
  );

  return (
    <div className="app">
      <header className="app__bar">
        <TargetBar
          target={target}
          scannedAt={state.scannedAt}
          recent={state.recent}
          scanning={phase === 'scanning'}
          freedThisSession={state.freedThisSession}
          onPick={() => void pickFolder()}
          onOpenPath={(path) => void openPath(path)}
          onRescan={() => target && void startScan(target.rootPath)}
          onCancel={() => void cancelScan()}
        />
      </header>

      {phase === 'ready' && <Filters filter={filter} onChange={setFilter} />}

      <main className="app__body">
        {phase === 'loading' && <p className="app__placeholder">불러오는 중…</p>}

        {phase === 'idle' && (
          <div className="empty">
            <p>{ko.target.neverScanned}</p>
            <button
              type="button"
              className="btn--primary"
              onClick={() => target && void startScan(target.rootPath)}
            >
              {ko.scan.start}
            </button>
          </div>
        )}

        {phase === 'scanning' && (
          <ScanProgress progress={state.progress} onCancel={() => void cancelScan()} />
        )}

        {phase === 'error' && state.errorReason && (
          <div className="empty">
            <p className="empty__error">{errorMessage(state.errorReason)}</p>
          </div>
        )}

        {phase === 'ready' && (
          <NodeTree
            nodes={nodes}
            expanded={expanded}
            sort={sort}
            filter={filter}
            selected={selected}
            onExpandedChange={setExpanded}
            onSortChange={setSort}
            onSelect={setSelected}
            onContextMenu={(index, x, y) => setMenu({ index, x, y })}
          />
        )}
      </main>

      <footer className="app__status">
        <span>전체 {totalLabel}</span>
        <SkippedNote count={state.skippedCount} />
        <LimitationsNote />
      </footer>

      {menu && menuNode && (
        <NodeContextMenu
          node={menuNode}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onDelete={() => {
            setPendingDelete(menu.index);
            setMenu(null);
          }}
          onReveal={() => {
            void window.api.invoke('node:reveal', { path: pathOf(menu.index) });
            setMenu(null);
          }}
          onRescan={() => {
            void rescanHere(menu.index);
            setMenu(null);
          }}
        />
      )}

      {deleteNode && pendingDelete !== null && !isDeletionBlocked(deleteNode) && (
        <DeleteDialog
          node={deleteNode}
          nodes={nodes}
          path={pathOf(pendingDelete)}
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {lastResult && (
        <DeleteResultNote result={lastResult} onDismiss={() => setLastResult(null)} />
      )}
    </div>
  );
}
