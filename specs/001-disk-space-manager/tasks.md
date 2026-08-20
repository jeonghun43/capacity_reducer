# Tasks: 디스크 용량 관리 도구

**Branch**: `001-disk-space-manager`
**Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

---

## 규칙

- `[P]` 표시가 있는 태스크는 **서로 다른 파일을 건드리므로 병렬 실행 가능**하다.
- 표시가 없으면 같은 파일을 만지거나 앞 태스크의 결과에 의존하므로 순서대로 실행한다.
- 각 태스크는 대상 파일 경로와 관련 FR 번호를 함께 적었다.
- 페이즈는 순서대로 진행한다. 앞 페이즈가 끝나기 전에 다음 페이즈를 시작하지 않는다.

### 핵심 불변 조건

구현 내내 다음 두 가지를 어기지 않는다.

1. **C 드라이브 전체 검사는 특수 케이스가 아니다.** `rootPath = "C:\\"` 인 평범한 입력일 뿐이다.
   `if (isFullDrive)` 같은 분기가 생기면 설계가 어긋난 것이다. (FR-004)
2. **삭제 안전성은 렌더러가 아니라 main 프로세스가 책임진다.** 버튼 비활성화는 UX일 뿐이다. (FR-030)

---

## Phase 1: Setup (T001–T006)

- [x] **T001** 프로젝트 초기화 — `package.json`, `tsconfig.json`(strict), `.gitignore`, `git init`
  - 경로: 리포지토리 루트
- [x] **T002** `electron-vite` 스캐폴드 구성 — main / preload / renderer 3개 엔트리
  - 경로: `electron.vite.config.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`
  - 의존: T001
- [x] **T003** BrowserWindow 보안 설정 — `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`, 외부 탐색 차단(`will-navigate`, `setWindowOpenHandler`)
  - 경로: `src/main/window.ts`
  - 의존: T002 / plan §10.1 / FR-010
  - 권한 승격 매니페스트를 넣지 않는다. 앱은 일반 사용자 권한으로 실행되어야 한다 (FR-010)
- [x] **T004** [P] Vitest 설정 + 테스트 스크립트
  - 경로: `vitest.config.ts`, `package.json`
- [x] **T005** [P] React 19 + `@tanstack/react-virtual` 설치, 렌더러 진입점과 기본 레이아웃 골격
  - 경로: `src/renderer/App.tsx`, `src/renderer/main.tsx`
- [x] **T006** [P] 한국어 문자열 상수 모듈 — 화면 문구를 한곳에 모은다 (FR-041)
  - 경로: `src/renderer/i18n/ko.ts`

---

## Phase 2: Foundational (T007–T015)

> 이 페이즈의 순수 로직은 **테스트를 먼저 작성한다.** 이후 모든 페이즈가 여기에 의존한다.

- [x] **T007** [P] 공유 타입 정의 — `ScanTarget`, `FsNode`, `ScanEvent`, `ScanSummary`,
  `SafetyGrade`, `RecentEntry`
  - 경로: `src/shared/types.ts`
  - plan §4, §6.1
- [x] **T008** [P] 경로 정규화 유틸 테스트 작성 — 드라이브 문자 대소문자, 후행 구분자,
  `..` 포함 경로가 동일 키로 수렴하는지
  - 경로: `src/main/utils/path.test.ts`
  - FR-036 (캐시 키 일관성)
- [x] **T009** 경로 정규화 유틸 구현 — `normalizePath`, `pathDepth`, `isAncestorOf`, `cacheKeyFor`
  - 경로: `src/main/utils/path.ts`
  - 의존: T008
- [x] **T010** [P] 안전 규칙 데이터 파일 작성 — 재생성 가능 / 보호됨 목록과 **한국어 설명**
  - 경로: `resources/rules.json`
  - FR-023, FR-024, FR-025 / plan §7.1, §7.2
- [x] **T011** [P] 규칙 매처 테스트 작성 — 우선순위(`C:\Windows\Temp` 는 보호됨이 아니라 재생성 가능),
  와일드카드 매칭, 미매칭 시 기본값 `caution`
  - 경로: `src/main/rules/matcher.test.ts`
  - FR-023 / plan §7.3
- [x] **T012** 규칙 매처 구현 — `rules.json` 로드(사용자 파일 우선, 없으면 번들 기본값) + 등급 판정
  - 경로: `src/main/rules/matcher.ts`
  - 의존: T009, T010, T011
- [x] **T013** **보호 관문 테스트 작성 — 거부 케이스 필수**
  - 반드시 포함: `C:\Windows` 거부 / 드라이브 루트 거부 / 깊이 1 이하 거부 /
    `..` 경로 이탈 거부 / 세션 루트 밖 경로 거부 /
    **`C:\Windows\System32` 를 검사 루트로 지정해도 여전히 거부** (FR-030)
  - 경로: `src/main/fsops/guard.test.ts`
- [x] **T014** 보호 관문 구현 — `assertDeletable(path, sessionRoot)`
  - 경로: `src/main/fsops/guard.ts`
  - 의존: T012, T013 / plan §8.2
- [x] **T015** [P] 크기/상대시간 포맷터 — `42.1 GB`, `2년 전` (FR-017, FR-020)
  - 경로: `src/renderer/utils/format.ts`

---

## Phase 3: 검사 엔진 (T016–T026)

- [x] **T016** [P] 순회 테스트용 임시 디렉터리 픽스처 헬퍼 — 지정한 구조의 폴더/파일 생성 후 정리
  - 경로: `src/main/scan/__fixtures__/tempTree.ts`
- [x] **T017** 순회 테스트 작성 — 크기 합산(FR-013), 하위 트리 mtime 최댓값(FR-019),
  10MB 축약 임계값 경계(plan §6.1)
  - 경로: `src/main/scan/walker.test.ts`
  - 의존: T016
- [x] **T018** `ScanEngine` 인터페이스 정의 + 단일 스레드 순회 구현 —
  `fs.opendirSync` 재귀, 평면 노드 배열 생성, 크기·mtime 상향 집계
  - 경로: `src/main/scan/engine.ts`, `src/main/scan/walker.ts`
  - 의존: T007, T017 / FR-013, FR-019 / plan §5.1, §6
- [x] **T019** **링크 건너뛰기와 재귀 루프 방어** — `dirent.isSymbolicLink()` 확인 후 미진입,
  방문한 디바이스+inode 기록, 깊이 상한 64
  - 경로: `src/main/scan/walker.ts`
  - 의존: T018 / plan §5.2
  - 검증: `AppData\Local\Application Data` 같은 자기참조 junction에서 무한 루프가 없어야 한다
- [x] **T020** 하드 제외 경로 처리 — `System Volume Information`, `$Recycle.Bin`,
  `pagefile.sys`, `hiberfil.sys`, `swapfile.sys`, `C:\Windows\CSC`
  - 경로: `src/main/scan/exclusions.ts`
  - 의존: T018 / plan §5.3
- [x] **T021** 오류 내성 — `EACCES`/`EPERM`/`EBUSY`/`ENOENT`/`ENAMETOOLONG` 을
  해당 노드만 `accessible: false` 로 표시하고 순회 계속, 건너뛴 개수 집계
  - 경로: `src/main/scan/walker.ts`
  - 의존: T018 / FR-008, FR-009 / plan §5.4
  - 테스트: 읽기 권한 없는 폴더를 만든 뒤 전체 검사가 완주하는지 확인
- [x] **T022** 검사 대상 검증 — `validateTarget`: 정규화 → 존재/디렉터리 확인 → 읽기 가능 확인,
  실패 시 사유 반환. 루트가 링크면 `fs.realpath` 로 1회 해석
  - 경로: `src/main/scan/target.ts`
  - 의존: T009 / FR-003, FR-005 / plan §4
- [x] **T023** worker_threads 풀 — 워커 수 `max(2, cpus/2)`, 최상위 하위 디렉터리 단위 분배,
  결과 병합
  - 경로: `src/main/scan/pool.ts`, `src/main/scan/worker.ts`
  - 의존: T018~T021 / FR-011 / plan §5.5
- [x] **T024** 검사 오케스트레이터 — 세션 생성, 진행률 **200ms 스로틀** 집계, 완료 요약 생성
  - 경로: `src/main/scan/orchestrator.ts`
  - 의존: T022, T023 / FR-006, FR-009
- [x] **T025** 취소 처리 — `AbortSignal` 을 워커에 전파, 각 워커는 디렉터리 단위로 확인 후 중단
  - 경로: `src/main/scan/orchestrator.ts`, `src/main/scan/worker.ts`
  - 의존: T024 / FR-007
  - 테스트: 검사 중 취소해도 프로세스가 응답 불능이 되지 않아야 한다
- [x] **T026** 노드에 안전 등급 부여 — 순회 결과에 규칙 매처를 적용해 `flags` 설정
  - 경로: `src/main/scan/annotate.ts`
  - 의존: T012, T024 / FR-023

---

## Phase 4: 검사 대상 선택과 캐시 (T027–T034)

- [x] **T027** [P] 캐시 저장소 테스트 작성 — 대상별 독립 저장(FR-036), 스키마 버전 불일치 처리
  - 경로: `src/main/cache/store.test.ts`
- [x] **T028** 캐시 저장소 구현 — `%APPDATA%\reduce-capacity\scans\<sha1(rootPath)>.json`,
  평면 노드 배열 직렬화, 스키마 버전 필드
  - 경로: `src/main/cache/store.ts`
  - 의존: T009, T027 / FR-034, FR-035, FR-036 / plan §9.1
- [x] **T029** 최근 대상 목록 — `index.json` 최신순 유지(최대 20개), 검사 완료 시 갱신
  - 경로: `src/main/cache/recent.ts`
  - 의존: T028 / FR-037
- [x] **T030** IPC 핸들러 등록 — plan §10.2 표의 전 채널
  - 경로: `src/main/ipc/handlers.ts`
  - 의존: T024, T028, T029
- [x] **T031** preload 브리지 — `contextBridge` 로 **화이트리스트된 채널만** 노출.
  `ipcRenderer` 통째 노출 금지
  - 경로: `src/preload/index.ts`
  - 의존: T030 / plan §10.1
- [x] **T032** 폴더 선택 대화상자 — `dialog.showOpenDialog({ properties: ['openDirectory'] })`
  - 경로: `src/main/ipc/handlers.ts`
  - 의존: T030 / FR-002a
- [x] **T033** 경로 붙여넣기 검증 채널 — `target:validate`, 실패 사유를 한국어로 반환
  - 경로: `src/main/ipc/handlers.ts`
  - 의존: T022, T030 / FR-002b, FR-003
- [x] **T034** 앱 기동 동작 — 기본 대상 `C:\` 진입, 캐시가 있으면 즉시 표시(FR-034),
  없으면 검사 시작 안내
  - 경로: `src/main/index.ts`, `src/renderer/App.tsx`
  - 의존: T028, T031 / FR-001, FR-034

---

## Phase 5: UI (T035–T044)

- [x] **T035** [P] `TargetBar` — 현재 대상 경로, 검사 시각, 대상 변경 버튼(폴더 선택 / 경로 입력),
  최근 대상 드롭다운, 다시 검사 버튼
  - 경로: `src/renderer/components/TargetBar.tsx`
  - 의존: T031 / FR-002, FR-035, FR-037
- [x] **T036** [P] `ScanProgress` — 현재 위치, 누적 용량, 항목 수, 취소 버튼,
  완료 시 확인 불가 개수 요약
  - 경로: `src/renderer/components/ScanProgress.tsx`
  - 의존: T031 / FR-006, FR-007, FR-009
- [x] **T037** 화면 행 투영 로직 — 평면 노드 배열에서 **펼쳐진 노드만** 행 목록으로 변환.
  가상 스크롤의 전제
  - 경로: `src/renderer/tree/projection.ts`
  - 의존: T007 / FR-016 / plan §10.3
  - 테스트: 10만 노드에서 투영이 화면 행 수에 비례하는 비용으로 끝나는지
- [x] **T038** `NodeTree` 가상 스크롤 골격 — `@tanstack/react-virtual`, 들여쓰기, 펼침 화살표
  - 경로: `src/renderer/components/NodeTree.tsx`
  - 의존: T037 / FR-015, FR-016
- [x] **T039** 컬럼 렌더링 — 이름 / 크기 / 비율 막대 / 마지막 수정 / 태그 배지 / 동작 버튼
  - 경로: `src/renderer/components/NodeRow.tsx`
  - 의존: T015, T038 / FR-014, FR-017, FR-018, FR-020, FR-023, FR-024
  - 주의: 마지막 수정 컬럼 제목은 **마지막 수정**이다. 마지막 사용으로 쓰지 않는다 (FR-022)
- [x] **T040** 정렬 — 기본 크기 내림차순, 펼친 하위도 동일 기준. 이름/날짜 정렬 토글
  - 경로: `src/renderer/tree/sort.ts`
  - 의존: T038 / FR-012, FR-015
- [x] **T041** 비율 막대 계산 — 형제 대비 비율 + 검사 루트 대비 백분율
  - 경로: `src/renderer/tree/ratio.ts`
  - 의존: T039 / FR-014 / plan §4
- [x] **T042** 축약된 소용량 파일 표시 — `기타 파일 1,204개 (340MB)` 한 줄
  - 경로: `src/renderer/components/NodeRow.tsx`
  - 의존: T039 / plan §6.1
- [x] **T043** [P] 필터 — 기간(6개월/1년/2년 이상 수정 없음), 안전 태그, 이름 검색.
  **화면 투영 단계에서만 적용**하고 원본 노드 배열은 변경하지 않는다
  - 경로: `src/renderer/components/Filters.tsx`, `src/renderer/tree/filter.ts`
  - 의존: T037 / FR-021, FR-026, FR-040
- [x] **T044** [P] 안전 태그 툴팁 — `rules.json` 의 한국어 설명 표시,
  보호됨 항목에는 삭제 불가 사유 표시
  - 경로: `src/renderer/components/SafetyBadge.tsx`
  - 의존: T039 / FR-024, FR-029

---

## Phase 6: 동작 (T045–T051)

- [x] **T045** 휴지통 삭제 구현 — `powershell.exe -NoProfile -NonInteractive` 로
  `Microsoft.VisualBasic.FileIO.FileSystem::DeleteFile/DeleteDirectory` 호출.
  **경로는 `execFile` 인자 배열로 전달** (문자열 보간 금지)
  - 경로: `src/main/fsops/recycle.ts`
  - 의존: T014 / FR-027 / plan §8.1
  - 테스트: 임시 파일을 삭제한 뒤 휴지통에 존재하는지 확인
- [x] **T046** 삭제 IPC 핸들러 — 요청을 받으면 **먼저 `assertDeletable` 관문을 통과시킨 뒤**
  삭제 실행. 렌더러가 보낸 경로를 신뢰하지 않는다
  - 경로: `src/main/ipc/handlers.ts`
  - 의존: T014, T045 / FR-029, FR-030 / plan §8.2
- [x] **T047** `DeleteDialog` — 이름·크기·항목 수 표시, 휴지통으로 이동함을 명시,
  기본 포커스는 취소 버튼
  - 경로: `src/renderer/components/DeleteDialog.tsx`
  - 의존: T046 / FR-028
- [x] **T048** 삭제 후 트리 갱신 — 노드 제거, **조상 크기 감산 갱신**(O(depth)),
  형제 비율 재계산, 세션 누적 확보 용량 갱신, 캐시 갱신
  - 경로: `src/renderer/tree/mutate.ts`, `src/main/cache/store.ts`
  - 의존: T046 / FR-031, FR-032 / plan §8.3
- [x] **T049** 부분 실패 처리 — 사용 중인 파일로 일부만 삭제된 경우
  성공/실패 개수와 사유를 표시
  - 경로: `src/renderer/components/DeleteResult.tsx`, `src/main/fsops/recycle.ts`
  - 의존: T045 / FR-033
- [x] **T050** 우클릭 컨텍스트 메뉴 — 여기만 다시 검사 / 탐색기에서 열기 / 삭제
  - 경로: `src/renderer/components/NodeContextMenu.tsx`
  - 의존: T039 / FR-002c, FR-039
- [x] **T051** 부분 재검사와 병합 — `node:rescan` 으로 하위 트리만 다시 순회한 뒤
  부모 캐시의 같은 위치에 병합하고 조상 크기를 갱신
  - 경로: `src/main/scan/rescan.ts`, `src/main/cache/store.ts`
  - 의존: T024, T028, T050 / FR-038 / plan §9.3
- [x] **T052** 탐색기에서 열기 — `shell.showItemInFolder`
  - 경로: `src/main/ipc/handlers.ts`
  - 의존: T030 / FR-039

---

## Phase 7: 마무리 (T053–T058)

- [x] **T053** Known Limitations UI 노출 — WinSxS 하드링크 중복 계산, 압축/스파스 파일,
  관리자 권한 없이 확인 불가한 위치, 클라우드 동기화 폴더.
  결과 화면 하단 안내와 해당 항목 툴팁에 표시
  - 경로: `src/renderer/components/LimitationsNote.tsx`
  - plan §12
- [x] **T054** 실제 성능 측정 — C 드라이브 전체(SC-2: 10분 이내),
  항목 5만 개 폴더(SC-3: 30초 이내), 캐시 복원(SC-4: 3초 이내).
  결과를 `plan.md` 하단에 기록
  - 의존: Phase 3~6 완료
  - 측정은 **관리자 권한 없는 일반 세션**에서 수행한다. 승격된 상태에서만 목표를 만족하는 것은 실패로 간주한다 (FR-010)
- [x] **T055** 메모리 사용량 확인 — C 드라이브 전체 검사 후 힙 사용량 측정.
  과하면 축약 임계값(기본 10MB) 조정
  - 의존: T054 / plan §6.1
- [x] **T056** [P] `electron-builder` NSIS 패키징 설정, `resources/rules.json` 동봉
  - 경로: `electron-builder.yml`
  - FR-025 (설치 후 사용자가 규칙을 수정할 수 있어야 한다)
- [x] **T057** [P] README — 무엇을 하는 도구인지, 설치·실행 방법,
  안전 규칙 수정 방법, 알려진 한계
  - 경로: `README.md`
- [x] **T058** 수용 시나리오 수동 검증 — `spec.md` §3의 시나리오 1~8을 순서대로 실행하고
  각 Then 조건을 확인. 특히 시나리오 8(검사 대상으로 지정한 시스템 폴더의 삭제 차단)
  - 의존: 전체

---

## 의존 관계 요약

```
Phase 1 (Setup)
   └─> Phase 2 (타입·경로·규칙·보호 관문)   ← 테스트 우선
          ├─> Phase 3 (검사 엔진)
          │      └─> Phase 4 (대상 선택·캐시·IPC)
          │             ├─> Phase 5 (UI)
          │             └─> Phase 6 (삭제·재검사)  ← T014 보호 관문에 직접 의존
          └──────────────────> Phase 7 (성능·패키징·수용 검증)
```

## 병렬 실행 가능 묶음

- **묶음 A** (Phase 1): T004, T005, T006
- **묶음 B** (Phase 2): T007, T008, T010, T011, T015
- **묶음 C** (Phase 5): T035, T036 / 이후 T043, T044
- **묶음 D** (Phase 7): T056, T057

## FR 커버리지

모든 태스크는 `spec.md` 의 FR 중 하나 이상으로 역추적된다.
FR-001~FR-041 전체가 최소 하나의 태스크에 대응한다 (T058에서 최종 확인).


---

## 완료 기록 (T058 수용 검증)

`spec.md` 3절의 시나리오 1~8 을 실제 Electron 앱에서 순서대로 실행해 검증했다.
렌더러는 preload 브리지와 실제 UI 만 사용했다 (내부 함수 직접 호출 없음).

| # | 시나리오 | 결과 |
|---|---|---|
| 1 | 첫 실행 → 전체 훑어보기 | 기본 대상 `C:\`, 크기 내림차순 정렬 확인 |
| 2 | 펼쳐서 원인까지 파고들기 | 들여쓰기된 하위 항목 표시 |
| 3 | 오래 방치된 폴더 발견 | 2년 필터 → 해당 항목만, "2년 전" 표기 |
| 4 | 재생성 가능 태그 + 설명 | 배지 + 툴팁 설명 노출 |
| 5 | 삭제 → 휴지통 → 즉시 반영 | 121MB → 91MB, 확보량 표시, 디스크에서 제거 |
| 6 | 특정 폴더만 지정 검사 | 상위 캐시 91MB 유지, 하위 28MB 별도 보관 |
| 7 | 재실행 시 즉시 표시 | 새 창에서 캐시 복원 |
| 8 | 보호된 항목 삭제 차단 | 시스템 경로 5개 전부 거부 |

**8/8 통과.**
