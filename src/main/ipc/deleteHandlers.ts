import { toColumns } from '@shared/columnar';
import type { NodeDeleteRequest, NodeRescanRequest, NodeRescanResponse } from '@shared/ipc';
import type { DeleteResult, FsNode } from '@shared/types';
import { assertDeletable } from '../fsops/guard';
import { moveToRecycleBin } from '../fsops/recycle';
import { findIndexByPath } from '../scan/lookup';
import { attachSubtree, detachChild, propagateSizeDelta } from '../scan/merge';
import { annotateSafety } from '../scan/annotate';
import { startScan } from '../scan/orchestrator';
import { validateTarget } from '../scan/target';
import type { AppState } from '../session';
import { normalizePath } from '../utils/path';

/**
 * 삭제와 부분 재검사 (T046, T049, T051).
 *
 * 핵심 규칙: **렌더러가 보낸 경로를 신뢰하지 않는다.** 삭제 버튼 비활성화는
 * UX 편의일 뿐이고, 실제 안전장치는 여기서 통과시키는 `assertDeletable` 이다
 * (plan 8.2절, FR-029, FR-030).
 */

const fail = (path: string, reason: string): DeleteResult => ({
  ok: false,
  freedBytes: 0,
  failures: [{ path, reason }],
});

export async function handleDelete(
  state: AppState,
  request: NodeDeleteRequest,
): Promise<DeleteResult> {
  const session = state.current;
  if (!session) {
    return fail(request.path, '표시 중인 검사 결과가 없습니다.');
  }

  // ── 관문. 이 검사를 통과하지 못하면 어떤 경우에도 삭제하지 않는다.
  const guard = assertDeletable(request.path, session.target.rootPath);
  if (!guard.ok) {
    return fail(request.path, guard.explain);
  }

  const path = guard.path;
  const index = findIndexByPath(session.nodes, session.target.rootPath, path);

  // 화면에 표시된 크기를 확보량으로 쓴다. 폴더를 지우기 직전에 하위를 다시
  // 세면 정확하지만, 그 비용(수만 번의 stat)이 삭제보다 오래 걸린다.
  const expectedBytes = index >= 0 ? session.nodes[index]!.size : 0;

  const outcome = await moveToRecycleBin(path);
  if (!outcome.ok) {
    // FR-033: 실패 사유를 그대로 전한다
    return { ok: false, freedBytes: 0, failures: [outcome.failure] };
  }

  // ── 삭제 성공: 트리에서 떼어내고 조상 크기를 갱신한다 (FR-031)
  if (index > 0) {
    detachChild(session.nodes, index);
    propagateSizeDelta(session.nodes, index, -expectedBytes);
    session.nodes[index] = { ...session.nodes[index]!, parent: -1, nextSibling: -1 };
    session.totalSize = session.nodes[0]!.size;

    // 캐시도 갱신한다. 그러지 않으면 다음 실행에서 지운 폴더가 되살아난 것처럼 보인다.
    state.cache.save({
      target: session.target,
      scannedAt: session.scannedAt,
      totalSize: session.totalSize,
      skippedCount: session.skippedCount,
      nodes: session.nodes,
    });
  }

  return { ok: true, freedBytes: expectedBytes, failures: [] };
}

/**
 * 하위 트리만 다시 검사해 현재 결과에 병합한다 (T051, FR-038).
 *
 * 증분 검사를 신뢰할 수 없는 대신(plan 9.2절) 사용자가 갱신 시점을 직접
 * 고르게 하는 방식이다. 정리 작업을 한 폴더만 몇 초 만에 다시 세어볼 수 있다.
 */
export async function handleRescan(
  state: AppState,
  request: NodeRescanRequest,
): Promise<NodeRescanResponse> {
  const session = state.current;
  if (!session) return { ok: false, reason: 'not-found' };

  const validation = validateTarget(request.path);
  if (!validation.ok) return { ok: false, reason: validation.reason };

  const path = normalizePath(validation.target.rootPath);
  const index = findIndexByPath(session.nodes, session.target.rootPath, path);
  if (index < 0) return { ok: false, reason: 'not-found' };

  const run = startScan(validation.target);
  const outcome = await run.result;

  const previousSize = session.nodes[index]!.size;
  const name = session.nodes[index]!.name;
  const parentIndex = session.nodes[index]!.parent;

  if (index === 0) {
    // 루트를 다시 검사했다 — 통째로 교체한다
    session.nodes = outcome.nodes;
  } else {
    // 옛 서브트리를 떼어내고 새로 붙인다
    detachChild(session.nodes, index);
    propagateSizeDelta(session.nodes, index, -previousSize);
    session.nodes[index] = { ...session.nodes[index]!, parent: -1, nextSibling: -1 };

    const rescanned: FsNode[] = outcome.nodes;
    rescanned[0]!.name = name;
    const attached = attachSubtree(session.nodes, parentIndex, rescanned);
    propagateSizeDelta(session.nodes, attached, session.nodes[attached]!.size);

    // 붙인 서브트리에 안전 등급을 다시 입힌다
    annotateSafety(session.nodes, { rootPath: session.target.rootPath });
  }

  session.totalSize = session.nodes[0]!.size;
  session.scannedAt = Date.now();

  state.cache.save({
    target: session.target,
    scannedAt: session.scannedAt,
    totalSize: session.totalSize,
    skippedCount: session.skippedCount,
    nodes: session.nodes,
  });

  return { ok: true, columns: toColumns(session.nodes), scannedAt: session.scannedAt };
}
