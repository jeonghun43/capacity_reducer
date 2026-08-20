/**
 * 화면 문구 (FR-041).
 *
 * 모든 사용자 노출 문자열은 여기 모은다. 컴포넌트에 문자열을 직접 쓰지 않는다.
 * 문구를 한곳에 두면 표현의 일관성을 검토하기 쉽고, FR-022 처럼
 * "표시 이름이 실제 측정값과 일치해야 한다"는 요구를 지키기 쉬워진다.
 */
export const ko = {
  app: {
    title: '디스크 용량 관리',
  },

  target: {
    label: '검사 대상',
    change: '대상 변경',
    pickFolder: '폴더 선택',
    pastePath: '경로 붙여넣기',
    recent: '최근 검사 대상',
    rescan: '다시 검사',
    defaultDriveLabel: 'C: 드라이브',
    scannedAt: (when: string) => `${when} 검사함`,
    neverScanned: '아직 검사하지 않았습니다',
  },

  scan: {
    start: '검사 시작',
    cancel: '검사 취소',
    scanning: '검사 중',
    currentPath: '현재 위치',
    bytesFound: '발견한 용량',
    itemsSeen: '확인한 항목',
    done: '검사 완료',
    canceled: '검사를 취소했습니다',
    // FR-009: 확인하지 못한 위치 요약
    skippedSummary: (n: number) => `${n.toLocaleString('ko-KR')}개 위치를 확인하지 못했습니다`,
    skippedHint: '권한이 없거나 다른 프로그램이 사용 중인 위치입니다.',
  },

  columns: {
    name: '이름',
    size: '크기',
    ratio: '비율',
    // FR-022: 마지막 "사용"이 아니라 "수정"이다. 접근 시각은 신뢰할 수 없다.
    modified: '마지막 수정',
    tag: '태그',
    actions: '동작',
  },

  tree: {
    // plan §6.1: 10MB 미만 파일은 개별 표시하지 않고 합산한다
    otherFiles: (count: number, size: string) =>
      `기타 파일 ${count.toLocaleString('ko-KR')}개 (${size})`,
    inaccessible: '확인 불가',
    inaccessibleHint: '권한이 없어 크기를 확인하지 못했습니다.',
    link: '링크(건너뜀)',
    linkHint: '다른 위치를 가리키는 링크입니다. 중복 계산을 막기 위해 따라가지 않습니다.',
    empty: '표시할 항목이 없습니다',
  },

  safety: {
    reclaimable: '재생성 가능',
    caution: '주의',
    protected: '보호됨',
  },

  filters: {
    label: '필터',
    all: '전체',
    unmodified6m: '6개월 이상 수정 없음',
    unmodified1y: '1년 이상 수정 없음',
    unmodified2y: '2년 이상 수정 없음',
    search: '이름으로 찾기',
    clear: '필터 해제',
  },

  actions: {
    delete: '삭제',
    reveal: '탐색기에서 열기',
    rescanHere: '여기만 다시 검사',
  },

  del: {
    title: '휴지통으로 이동',
    // FR-028: 이름·크기·항목 수를 명시하고 휴지통 이동임을 분명히 한다
    confirm: (name: string, size: string, items: number) =>
      `${name} (${size}, ${items.toLocaleString('ko-KR')}개 항목)을 휴지통으로 옮깁니다.`,
    recoverable: '휴지통에서 되돌릴 수 있습니다.',
    ok: '휴지통으로 이동',
    cancel: '취소',
    // FR-029: 보호됨 항목은 삭제 불가
    blocked: '이 항목은 삭제할 수 없습니다',
    freedThisSession: (size: string) => `이번에 확보한 용량: ${size}`,
    // FR-033: 부분 실패
    partialFailure: (ok: number, failed: number) =>
      `${ok.toLocaleString('ko-KR')}개를 옮겼고 ${failed.toLocaleString('ko-KR')}개는 실패했습니다.`,
    inUse: '다른 프로그램이 사용 중입니다.',
  },

  errors: {
    notFound: '경로를 찾을 수 없습니다.',
    notDirectory: '폴더가 아닙니다.',
    notReadable: '읽을 권한이 없습니다.',
    unknown: '알 수 없는 오류가 발생했습니다.',
  },

  limitations: {
    title: '숫자를 볼 때 알아두세요',
    hardlink: 'WinSxS 등 일부 시스템 폴더는 같은 파일을 여러 번 세어 실제보다 크게 보입니다.',
    sparse: '압축되거나 비어 있는 영역이 있는 파일은 실제 디스크 점유량과 다를 수 있습니다.',
    permission: '관리자 권한 없이 실행하므로 일부 위치는 확인하지 못합니다.',
    cloud: 'OneDrive 같은 클라우드 폴더의 온라인 전용 파일은 실제로는 디스크를 차지하지 않습니다.',
    snapshot: '결과는 검사 시점의 값입니다.',
  },
} as const;
