import { NodeFlag, hasFlag, type FsNode } from '@shared/types';
import { ko } from '../i18n/ko';

/**
 * 안전 태그 배지 (T044, FR-023, FR-024).
 *
 * 배지만 있고 설명이 없으면 판단 비용이 줄지 않는다. 사용자가 폴더의 정체를
 * 몰라도 결정할 수 있게 하는 것이 목적이므로, 툴팁 설명이 배지의 본체다.
 */

export type Grade = 'reclaimable' | 'caution' | 'protected';

export function gradeOf(node: FsNode): Grade {
  if (hasFlag(node.flags, NodeFlag.Protected)) return 'protected';
  if (hasFlag(node.flags, NodeFlag.Reclaimable)) return 'reclaimable';
  return 'caution';
}

/**
 * 툴팁 문구.
 *
 * 규칙별 상세 설명(rules.json 의 explain)은 main 프로세스에 있고 노드에는
 * 등급 플래그만 실려 온다 — 25만 노드에 설명 문자열을 붙이면 전송량이 커진다.
 * 여기서는 등급 수준의 안내를 보여주고, 자세한 사유는 삭제 확인 시점에 받는다.
 */
const HINTS: Record<Grade, string> = {
  reclaimable: '지워도 프로그램이 필요할 때 다시 만듭니다.',
  caution: '사용자가 만든 자료일 수 있습니다. 내용을 확인하고 판단하세요.',
  protected: '운영체제나 설치된 프로그램에 필요합니다. 삭제할 수 없습니다.',
};

export function SafetyBadge({ node }: { node: FsNode }): React.JSX.Element | null {
  const grade = gradeOf(node);

  // '주의'는 기본값이라 모든 줄에 배지가 붙으면 화면이 시끄러워지고
  // 정작 눈에 띄어야 할 '재생성 가능'이 묻힌다.
  if (grade === 'caution') return null;

  return (
    <span className={`badge badge--${grade}`} title={HINTS[grade]}>
      {ko.safety[grade]}
    </span>
  );
}

/** 링크·접근 불가 등 부가 표식 */
export function NodeMarks({ node }: { node: FsNode }): React.JSX.Element | null {
  const marks: Array<{ text: string; hint: string }> = [];

  if (hasFlag(node.flags, NodeFlag.Link)) {
    marks.push({ text: ko.tree.link, hint: ko.tree.linkHint });
  }
  if (hasFlag(node.flags, NodeFlag.Inaccessible)) {
    marks.push({ text: ko.tree.inaccessible, hint: ko.tree.inaccessibleHint });
  }

  if (marks.length === 0) return null;

  return (
    <>
      {marks.map((mark) => (
        <span key={mark.text} className="badge badge--muted" title={mark.hint}>
          {mark.text}
        </span>
      ))}
    </>
  );
}
