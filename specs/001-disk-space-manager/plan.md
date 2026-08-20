# Implementation Plan: 디스크 용량 관리 도구

**Branch**: `001-disk-space-manager`
**Spec**: [spec.md](./spec.md)
**Created**: 2026-08-18

---

## 1. Summary

`spec.md`의 요구사항을 **Electron 데스크톱 앱**으로 구현한다.

핵심 설계 결정은 하나다: **모든 검사를 `rootPath` 하나를 받는 단일 경로로 일반화한다.**
C 드라이브 전체 검사는 `rootPath = "C:\\"` 인 평범한 케이스일 뿐, 전용 코드 경로를 두지 않는다
(FR-004). 이 규칙이 깨지면 전체 검사용 코드와 폴더 검사용 코드가 갈라지면서
버그가 두 배로 늘어난다.

### 왜 데스크톱 앱인가

브라우저 확장은 검토 대상이 아니다. 확장은 브라우저 샌드박스 안에서만 동작하며
로컬 파일시스템을 재귀 순회하거나 파일을 삭제할 방법이 원천적으로 없다.
따라서 선택지는 데스크톱 앱이거나 CLI였고, 사용자가 Electron 데스크톱 앱을 선택했다.

## 2. Technical Context

| 항목 | 값 | 비고 |
|---|---|---|
| 런타임 | Node.js 22 (설치 확인됨) | Electron 번들 Node 사용 |
| 언어 | TypeScript 5.x (strict) | |
| 셸 | Electron 3x.x | |
| 빌드 | Vite + `electron-vite` | main / preload / renderer 3개 엔트리 |
| UI | React 19 + `@tanstack/react-virtual` | 가상 스크롤 필수 (FR-016) |
| 병렬 처리 | `node:worker_threads` | |
| 테스트 | Vitest | 순수 로직 단위 테스트 중심 |
| 패키징 | `electron-builder` (NSIS) | |
| 대상 OS | Windows 11 전용 | 크로스 플랫폼 고려하지 않음 |
| 권한 | 일반 사용자 (관리자 승격 없음) | FR-010 |

**의도적으로 쓰지 않는 것**: 네이티브 애드온(`node-gyp` 빌드 체인 회피),
파일 삭제용 서드파티 패키지(삭제는 직접 통제한다), 상태 관리 라이브러리(과함).

## 3. Architecture

```
┌─────────────────────────── Electron Main ───────────────────────────┐
│  scan/orchestrator.ts   검사 세션 수명주기, 진행률 집계, 취소       │
│  scan/walker.ts         디렉터리 순회 (워커 안에서 실행)            │
│  scan/pool.ts           worker_threads 풀                           │
│  rules/matcher.ts       안전 등급 판정                              │
│  fsops/recycle.ts       휴지통 이동                                 │
│  fsops/guard.ts         보호 경로 검증 (삭제 최종 관문)             │
│  cache/store.ts         검사 결과 저장/복원                         │
│  ipc/handlers.ts        채널 등록                                   │
└──────────────────────────────┬──────────────────────────────────────┘
                               │ contextBridge (허용 채널만)
┌──────────────────────────────┴──────────────────────────────────────┐
│  Renderer (React)                                                   │
│  TargetBar   현재 검사 대상 + 대상 변경 + 최근 목록                 │
│  ScanProgress 진행률 화면 + 취소                                    │
│  NodeTree    가상 스크롤 트리 (이름/크기/비율/수정일/태그)          │
│  Filters     기간 필터 + 안전 태그 필터 + 이름 검색                 │
│  DeleteDialog 확인 대화상자                                         │
└─────────────────────────────────────────────────────────────────────┘
```

렌더러는 **파일시스템에 직접 접근하지 않는다.** 모든 파일 작업은 IPC를 거쳐
main 프로세스에서만 수행된다.

## 4. 검사 대상 추상화 (ScanTarget) — FR-001~FR-005

```ts
type ScanTarget = {
  rootPath: string;              // 정규화된 절대 경로
  label: string;                 // 화면 표시용 (예: "C: 드라이브", "Downloads")
  kind: 'drive' | 'folder';      // 표시에만 쓰이고 로직을 가르지 않는다
};
```

앱 기동 시 기본값은 `{ rootPath: 'C:\', label: 'C: 드라이브', kind: 'drive' }`.

**대상 진입 전 검증** (`validateTarget`, FR-003):

1. 경로 정규화 — `path.resolve` + 후행 구분자 정리 + 드라이브 문자 대문자화
   (캐시 키가 경로에서 파생되므로 `c:\users` 와 `C:\Users\` 가 다른 대상으로 갈리면 안 된다)
2. `fs.stat` 으로 존재 여부와 디렉터리 여부 확인
3. `fs.opendir` 로 실제 읽기 가능 여부 확인
4. 실패하면 `{ ok: false, reason }` 을 반환하고 검사를 시작하지 않는다

**루트가 링크인 경우**: 검사 루트에 한해 `fs.realpath` 로 한 번 해석해 실제 경로를 사용한다.
하위 계층의 링크는 계속 건너뛴다(§5 참조). 루트만 예외인 이유는,
사용자가 링크 경로를 직접 지정했다면 그 대상을 보겠다는 의도가 명확하기 때문이다.

**비율 계산**: 비율 막대와 전체 대비 백분율은 **해당 검사의 루트를 100%로** 계산한다.
따라서 폴더만 검사해도 비율 표시가 의미를 가진다.

## 5. 검사 엔진 — FR-006~FR-011

### 5.1 순회 방식

`fs.opendirSync` + `dirent.isDirectory()` 로 재귀 순회한다.
NTFS MFT를 직접 읽는 방식(WizTree 계열)은 훨씬 빠르지만 관리자 권한이 상시 필요하고
NTFS가 아닌 볼륨을 지원하지 못해 채택하지 않았다. 다만 `ScanEngine` 인터페이스를 두어
나중에 MFT 백엔드를 끼워 넣을 수 있게 한다.

```ts
interface ScanEngine {
  scan(rootPath: string, opts: ScanOptions, signal: AbortSignal): AsyncIterable<ScanEvent>;
}
```

### 5.2 링크와 재귀 루프 — 반드시 처리해야 하는 함정

Windows의 `C:\Users\<user>\AppData\Local\Application Data` 는 자기 자신을 가리키는
junction이다. 순진한 재귀는 여기서 무한 루프에 빠지거나 경로 길이 한계에서 터진다.
`Documents and Settings`, `My Documents` 등도 하위 호환용 junction이다.

**대응**: 재귀하기 전 `dirent.isSymbolicLink()` 를 확인하고 `true` 면 내려가지 않는다.
Node는 junction과 symlink를 모두 이 조건으로 판별한다. 건너뛴 링크는 크기 0으로 표시하되
"링크(건너뜀)" 플래그를 붙여 사용자가 착각하지 않게 한다.

추가 안전장치로 방문한 디바이스+inode 쌍을 기록해 중복 진입을 막고,
재귀 깊이 상한(기본 64)을 둔다.

### 5.3 하드 제외 경로

읽을 수 없거나 읽어도 의미가 없는 위치는 순회 자체를 건너뛴다.

- `System Volume Information`
- `$Recycle.Bin` — 별도 요약으로만 보여준다
- `pagefile.sys`, `hiberfil.sys`, `swapfile.sys` — 크기는 기록하되 삭제 불가로 표시
- `C:\Windows\CSC`

### 5.4 오류 내성 (FR-008)

`EACCES`, `EPERM`, `EBUSY`, `ENOENT`(검사 중 삭제됨), `ENAMETOOLONG` 은 모두
해당 노드만 `accessible: false` 로 표시하고 **순회를 계속한다.**
세션 종료 시 건너뛴 개수를 집계해 요약에 넣는다 (FR-009).

`ENOENT` 를 별도로 다루는 이유: 긴 검사 중 다른 프로그램이 파일을 지우는 일이 실제로 흔하며,
이것은 오류가 아니라 정상 상황이다.

### 5.5 병렬 처리와 진행률

- 워커 수 = `max(2, floor(os.cpus().length / 2))`. 디스크 I/O 바운드라 코어 수만큼 띄워도 이득이 없다.
- 최상위 하위 디렉터리 단위로 작업을 나눠 워커에 분배한다.
- 진행률 이벤트는 **200ms 스로틀**로 렌더러에 보낸다. 파일 단위로 보내면 IPC가 병목이 된다.
- 취소는 `AbortSignal` 을 워커에 전파하고, 각 워커는 디렉터리 하나를 끝낸 뒤 확인한다 (FR-007).

## 6. 데이터 모델과 메모리 전략

C 드라이브 전체는 파일 100만 개를 넘길 수 있다. 전부 객체로 들고 있으면 수백 MB를 쓴다.

### 6.1 노드 축약 규칙

**디렉터리는 전부 보관하고, 파일은 10MB 이상만 개별 노드로 유지한다.**
나머지 작은 파일들은 부모 디렉터리에 합산한다.

```ts
type FsNode = {
  name: string;
  size: number;          // 하위 전체 합계 (FR-013)
  mtimeMs: number;       // 하위 트리 최댓값 (FR-019)
  isDir: boolean;
  flags: number;         // 비트 플래그: 접근불가 | 링크 | 보호됨 | 재생성가능 | 주의
  parent: number;        // 평면 배열 인덱스
  firstChild: number;    // -1 이면 잎
  nextSibling: number;
  otherFilesSize: number;   // 축약된 작은 파일들의 합계
  otherFilesCount: number;
};
```

트리를 중첩 객체가 아닌 **평면 배열 + 인덱스 링크**로 표현한다.
직렬화가 빠르고, GC 압력이 낮고, 가상 스크롤에서 필요한 구간만 훑기 좋다.

축약된 파일들은 UI에서 `기타 파일 1,204개 (340MB)` 한 줄로 표시한다.
사용자의 목표는 GB 단위 폴더를 찾는 것이므로 10MB 미만 파일의 개별 표시는 가치가 없다.
임계값은 설정으로 조정 가능하게 둔다.

### 6.2 하위 트리 mtime 집계 (FR-019, FR-022)

**중요한 함정**: Windows 10부터 NTFS는 마지막 *접근* 시각 갱신이 기본 비활성이다
(`NtfsDisableLastAccessUpdate` 기본값 1). 따라서 `atime` 은 신뢰할 수 없고,
이를 마지막 사용 시각으로 표시하면 사용자를 오도한다.

**결정**: `mtime` 만 사용한다. 폴더는 하위 트리 전체의 `mtime` 최댓값을 올려 계산한다.
UI 컬럼 이름도 마지막 사용이 아니라 **마지막 수정**으로 표기한다 (FR-022).
`plan.md`와 UI 툴팁 양쪽에 이 제약을 명시한다.

## 7. 안전 태그 규칙 — FR-023~FR-026

규칙은 코드가 아니라 **데이터 파일**(`resources/rules.json`)로 분리한다.
새 캐시 위치를 추가할 때 앱을 다시 빌드할 필요가 없어야 한다 (FR-025).

```jsonc
{
  "version": 1,
  "rules": [
    {
      "id": "node-modules",
      "match": { "type": "basename", "value": "node_modules" },
      "grade": "reclaimable",
      "label": "재생성 가능",
      "explain": "npm install 로 언제든 다시 받을 수 있습니다. 인터넷 연결이 필요합니다."
    },
    {
      "id": "windows-root",
      "match": { "type": "path", "value": "C:\Windows" },
      "grade": "protected",
      "label": "보호됨",
      "explain": "운영체제 폴더입니다. 삭제하면 Windows가 부팅되지 않습니다."
    }
  ]
}
```

### 7.1 재생성 가능 (reclaimable)

`node_modules`, `__pycache__`, `.venv`, `venv`, `.pytest_cache`, `.mypy_cache`,
`target` (Rust), `.gradle/caches`, `.nuget/packages`, `.cargo/registry`,
`AppData\Local\Temp`, `AppData\Local\npm-cache\_cacache`, `AppData\Local\pip\Cache`,
`AppData\Local\*\Cache`, `AppData\Local\*\Code Cache`, `AppData\Local\Yarn\Cache`,
`C:\Windows\SoftwareDistribution\Download`, `C:\Windows\Temp`

각 항목에 **무엇을 다시 받게 되는지** 한국어 설명을 반드시 붙인다 (FR-024).
설명 없는 안전 태그는 판단 비용을 줄이지 못한다.

### 7.2 보호됨 (protected) — 삭제 차단

- 드라이브 루트 (`C:\`, `D:\` …)
- 경로 깊이 1 이하 (`C:\Users` 등)
- `C:\Windows` 및 그 하위 전체 (단, 위 재생성 가능 규칙에 걸리는 하위는 예외)
- `C:\Program Files`, `C:\Program Files (x86)`
- `C:\ProgramData\Microsoft`
- `%APPDATA%\Microsoft` (Roaming)
- 현재 사용자 홈 디렉터리 자체

### 7.3 우선순위

`protected` > `reclaimable` > `caution`(기본값).
더 구체적인(긴) 경로 패턴이 먼저 적용된다.
이 때문에 `C:\Windows\Temp` 는 `C:\Windows` 하위지만 재생성 가능으로 판정된다.

### 7.4 대상 지정이 보호를 해제하지 않는다 (FR-030)

**보호 판정은 항상 노드의 절대 경로로 이루어진다.** 검사 루트 기준 상대 경로가 아니다.
사용자가 `C:\Windows\System32` 를 검사 대상으로 직접 지정하더라도
그 안의 항목은 여전히 보호됨으로 판정되어 삭제가 차단된다.
검사 루트로 지정했다는 사실이 권한 승격으로 이어져서는 안 된다.

## 8. 삭제 구현 — FR-027~FR-033

### 8.1 휴지통 이동

네이티브 애드온이나 서드파티 패키지 없이, PowerShell을 통해 Windows 정식 휴지통 API를 호출한다.

```powershell
Add-Type -AssemblyName Microsoft.VisualBasic
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
  $path, 'OnlyErrorDialogs', 'SendToRecycleBin')
```

파일은 `DeleteFile`, 폴더는 `DeleteDirectory` 를 쓴다.
`child_process.execFile` 로 `powershell.exe -NoProfile -NonInteractive` 를 호출하고,
경로는 인자 배열로 전달한다 (문자열 보간 금지 — 경로에 포함된 특수문자로 인한 명령 주입 방지).

`fs.rm` 을 쓰지 않는 이유: 영구 삭제이며 복구가 불가능하다. FR-027이 금지한다.

### 8.2 삭제 전 최종 관문 (`fsops/guard.ts`)

**렌더러가 보낸 경로를 신뢰하지 않는다.** main 프로세스에서 삭제 직전에 다시 검증한다.

1. 경로 정규화 후 절대 경로인지 확인
2. `..` 를 통한 경로 이탈이 없는지 확인
3. 보호 규칙 재적용 — `protected` 면 거부
4. 현재 검사 세션의 루트 안에 있는 경로인지 확인
5. 대상이 실제로 존재하는지 확인

렌더러 측 버튼 비활성화(FR-029)는 UX일 뿐이고, 실제 안전장치는 이 관문이다.
이 검증에 대한 테스트는 **거부 케이스를 반드시 포함한다** (§11).

### 8.3 삭제 후 처리

- 삭제된 노드를 트리에서 제거하고 **모든 조상의 `size` 를 감산 갱신**한다 (FR-031).
  전체 재계산 대신 조상 경로만 따라 올라가며 빼면 O(depth)로 끝난다.
- 형제 비율 막대를 다시 계산한다.
- 세션 누적 확보 용량에 더한다 (FR-032).
- 부분 실패 시(폴더 안 일부 파일이 사용 중) 성공/실패 개수와 사유를 표시한다 (FR-033).
- 삭제 후 캐시 파일을 갱신한다.

## 9. 캐시 — FR-034~FR-038

### 9.1 저장 위치와 키

```
%APPDATA%\reduce-capacity\
├── index.json                  최근 검사 대상 목록 (최신순, 최대 20개)
├── rules.json                  사용자가 수정 가능한 안전 규칙 (없으면 번들 기본값)
└── scans\
    ├── 3f8a...c1.json          sha1(정규화된 rootPath) 를 파일명으로
    └── 9b2e...77.json
```

캐시 키를 경로 해시로 잡으면 **검사 대상마다 결과가 독립 보관된다** (FR-036).
특정 폴더를 검사해도 C 드라이브 전체 결과가 날아가지 않는다.
파일 안에는 원본 `rootPath`, 검사 시각, 스키마 버전, 총 용량, 평면 노드 배열을 담는다.

`index.json` 항목: `{ rootPath, label, kind, scannedAt, totalSize, nodeCount }`.
최근 대상 목록 UI가 이걸 그대로 읽는다 (FR-037).

스키마 버전이 다르면 캐시를 무시하고 재검사를 안내한다.

### 9.2 증분 검사를 하지 않는 이유

디렉터리의 `mtime` 은 **직속 자식이 추가/삭제될 때만** 갱신되고,
깊은 하위의 변경은 반영하지 않는다. 따라서 "mtime이 그대로면 하위도 그대로"라는 가정은
틀렸고, 이를 근거로 한 증분 검사는 조용히 잘못된 크기를 보여준다.
**틀린 숫자는 느린 검사보다 나쁘다.** v1에서는 시도하지 않는다.

### 9.3 대신 부분 재검사 (FR-038)

증분 검사의 실용적 대체물로, 사용자가 트리에서 폴더를 우클릭해
**여기만 다시 검사**를 실행할 수 있다 (FR-002c).

- 해당 하위 트리만 다시 순회한다
- 결과를 부모 캐시의 같은 위치에 **병합**하고 조상 크기를 갱신한다
- 사용자가 갱신 시점을 직접 통제하므로 잘못된 자동 판단이 개입하지 않는다

같은 동작을 독립 검사 대상으로도 실행할 수 있다 — 그 경우 별도 캐시가 생긴다.

## 10. Electron 보안과 IPC 계약

### 10.1 창 설정

```ts
new BrowserWindow({
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    preload: path.join(__dirname, '../preload/index.js'),
  },
});
```

`preload` 는 `contextBridge.exposeInMainWorld` 로 **명시적으로 화이트리스트된 채널만** 노출한다.
`ipcRenderer` 를 통째로 넘기지 않는다.

외부 URL 탐색과 새 창 열기를 모두 차단한다 (`will-navigate`, `setWindowOpenHandler`).

### 10.2 IPC 채널

| 채널 | 방향 | 요청 | 응답 | FR |
|---|---|---|---|---|
| `target:pickFolder` | invoke | — | `ScanTarget \| null` | FR-002a |
| `target:validate` | invoke | `{ path }` | `{ ok, target? , reason? }` | FR-002b, FR-003 |
| `target:recent` | invoke | — | `RecentEntry[]` | FR-002d, FR-037 |
| `scan:start` | invoke | `{ rootPath }` | `{ sessionId }` | FR-001, FR-002 |
| `scan:progress` | send (M→R) | `{ sessionId, currentPath, bytesFound, itemsSeen }` | — | FR-006 |
| `scan:cancel` | invoke | `{ sessionId }` | `{ ok }` | FR-007 |
| `scan:result` | send (M→R) | `{ sessionId, nodes, summary }` | — | FR-009 |
| `node:children` | invoke | `{ sessionId, nodeIndex }` | `FsNode[]` | FR-015 |
| `node:rescan` | invoke | `{ sessionId, path }` | `{ merged: true }` | FR-038 |
| `node:delete` | invoke | `{ sessionId, path }` | `{ ok, freedBytes, failures[] }` | FR-027~FR-033 |
| `node:reveal` | invoke | `{ path }` | `{ ok }` | FR-039 |
| `cache:load` | invoke | `{ rootPath }` | `{ nodes, scannedAt } \| null` | FR-034, FR-035 |

`node:reveal` 은 `shell.showItemInFolder` 를 쓴다 (직접 `explorer.exe` 를 호출하지 않는다).


## 10.3 렌더러 UI 구성 — FR-012~FR-021, FR-028, FR-040, FR-041

모든 문구는 한국어다 (FR-041).

**TargetBar** (상단 고정) — 현재 검사 대상 경로와 검사 시각(FR-035), 대상 변경 버튼
(폴더 선택 / 경로 붙여넣기), 최근 대상 드롭다운, 다시 검사 버튼, 세션 누적 확보 용량(FR-032).

**NodeTree** (본문) — `@tanstack/react-virtual` 기반 가상 스크롤 (FR-016).
평면 노드 배열에서 **펼쳐진 노드만** 화면 행 목록으로 투영하므로 수십만 항목에서도
스크롤 비용이 화면 행 수에 비례한다.

| 컬럼 | 내용 | FR |
|---|---|---|
| 이름 | 들여쓰기 + 펼침 화살표 + 폴더/파일 아이콘 | FR-015 |
| 크기 | `42.1 GB` 형태, 사람이 읽는 단위 | FR-017 |
| 비율 | 형제 대비 막대 + 검사 루트 대비 백분율 | FR-014 |
| 마지막 수정 | `2년 전` 상대 표현, 마우스 올리면 정확한 날짜 | FR-018, FR-020 |
| 태그 | 재생성 가능 / 주의 / 보호됨 배지 + 설명 툴팁 | FR-023, FR-024 |
| 동작 | 삭제 버튼(보호됨이면 비활성 + 사유 툴팁), 탐색기에서 열기 | FR-029, FR-039 |

기본 정렬은 크기 내림차순이며, 펼친 하위도 같은 기준으로 정렬된다 (FR-012, FR-015).

**Filters** — 기간 필터(6개월/1년/2년 이상 수정 없음, FR-021), 안전 태그 필터(FR-026),
이름 검색(FR-040). 필터는 화면 투영 단계에서만 적용하고 원본 노드 배열은 건드리지 않는다.

**DeleteDialog** — 대상 이름, 크기, 포함 항목 수를 명시하고 휴지통으로 이동한다는 점을
분명히 밝힌다 (FR-028). 기본 포커스는 취소 버튼에 둔다.

**ScanProgress** — 현재 검사 위치, 누적 발견 용량, 처리 항목 수, 취소 버튼 (FR-006, FR-007).
검사 완료 시 확인하지 못한 위치 개수를 요약한다 (FR-009).
## 11. 테스트 전략

Vitest로 **순수 로직 위주**로 검증한다. Electron 창을 띄우는 E2E는 v1 범위 밖.

| 대상 | 방식 | 필수 케이스 |
|---|---|---|
| 경로 정규화 | 단위 | 대소문자 드라이브 문자, 후행 구분자, UNC 경로가 같은 키로 수렴하는지 |
| 규칙 매처 | 단위 | 우선순위(`C:\Windows\Temp` → 재생성 가능), 와일드카드, 알 수 없는 경로는 `caution` |
| **보호 관문** | 단위 | **거부 케이스 필수** — `C:\Windows`, 드라이브 루트, `..` 이탈, 세션 루트 밖 경로, 검사 루트로 지정된 시스템 폴더 |
| 순회 엔진 | 임시 디렉터리 픽스처 | 크기 합산, 하위 mtime 최댓값, 링크 건너뛰기, 권한 오류 후 진행 지속, 취소 |
| 노드 축약 | 단위 | 10MB 임계값 경계, `otherFilesSize` 합계 정확성 |
| 캐시 | 단위 | 대상별 독립 저장, 스키마 버전 불일치 처리, 부분 재검사 병합 |

**자기참조 링크 픽스처**는 Windows에서 junction 생성에 권한이 필요할 수 있으므로,
링크 생성이 실패하면 해당 테스트를 건너뛰되 **조용히 통과시키지 않고 skip으로 표시**한다.

## 12. Known Limitations

문서화하고 UI에도 노출한다. 숨기면 사용자가 숫자를 신뢰할 수 없게 된다.

1. **하드링크 중복 계산** — `C:\Windows\WinSxS` 는 하드링크가 대부분이라
   합산 크기가 실제 점유량보다 크게 나온다. 실제로는 지울 수도 없는 폴더이므로
   보호됨으로 표시하고 툴팁에 이 사실을 적는다.
2. **압축/스파스 파일** — 논리 크기를 보고하므로 디스크 실제 점유량과 다를 수 있다.
3. **관리자 권한 없음** — 일부 시스템 폴더는 확인 불가로 남는다 (FR-008, FR-009로 노출).
4. **검사 중 변경** — 결과는 검사 시점의 근사치다. 검사 시각을 항상 함께 표시한다 (FR-035).
5. **클라우드 동기화 폴더** — OneDrive 등의 온라인 전용 파일은 논리 크기로 잡히지만
   실제 디스크는 차지하지 않는다. v1은 구분하지 않는다.

## 13. Constitution Check

| 원칙 | 준수 방법 |
|---|---|
| 파괴적 동작은 기본 차단 | 휴지통만 사용, 영구 삭제 미구현, main 프로세스 최종 검증 |
| 정책은 코드가 아닌 데이터 | 안전 규칙을 `rules.json` 으로 분리 |
| 측정할 수 없는 값을 지어내지 않음 | `atime` 미사용, 마지막 수정으로 정직하게 표기 |
| 특수 케이스를 만들지 않음 | 전체 검사와 폴더 검사가 동일한 `rootPath` 경로를 탄다 |
| 의존성 최소화 | 네이티브 애드온 없음, 삭제용 서드파티 패키지 없음 |
| 실패해도 전진 | 접근 불가 항목은 표시하고 계속 진행 |

---

## 14. 실측 결과 (T054, T055)

측정 환경: 사용자 노트북, Windows 11, 관리자 권한 없음, 워커 수 기본값.
실제 Electron 앱에서 렌더러가 preload 브리지로만 조작해 측정했다.

### 검사 시간

| 대상 | 순수 순회 | 직렬화+IPC+캐시 | 총 | 노드 수 | 용량 |
|---|---|---|---|---|---|
| `AppData\Local` | 27.9초 | 0.16초 | 28.1초 | 42,385 | 119.7 GB |
| `C:\Windows` | 41.9초 | — | 41.9초 | 164,952 | 37.1 GB |
| `C:\` (콜드 캐시) | 277초 | — | 277초 | 250,527 | 218.1 GB |
| `C:\` (웜 캐시) | **111초** | 1.06초 | 112초 | 252,151 | 217.9 GB |

OS 파일 캐시 상태에 따라 C 드라이브 전체가 111~277초로 갈린다. 둘 다
SC-2(10분) 안이지만, 사용자에게는 "몇 분 걸린다"고 안내하는 편이 정직하다.

### 캐시 복원 (SC-4)

| 대상 | 캐시 파일 | 복원 시간 |
|---|---|---|
| `AppData\Local` (42K 노드) | 2.2 MB | 115 ms |
| `C:\` (252K 노드) | 19.8 MB | **710 ms** |

열 지향 직렬화(§9.1)의 효과다. 노드를 객체 배열로 저장했다면 파일이
수십 MB로 불어나고 파싱만으로 SC-4 를 넘겼을 것이다.

### 메모리 (T055)

| 프로세스 | `AppData\Local` | `C:\` 전체 |
|---|---|---|
| main | 26 MB | 31 MB |
| renderer | 14 MB | 98 MB |

25만 노드에 렌더러 98 MB. 축약 임계값(10 MB)을 조정할 필요는 없다 —
축약이 없었다면 파일 수가 수백만이라 감당하지 못했을 값이다.

### 화면 반응성 (FR-016)

가상 스크롤이 실제로 동작한다. 25만 노드를 들고 있어도 DOM 에 존재하는
행은 화면에 보이는 **17~25개**뿐이고, 열 지향 데이터를 훑는 비용은 1.4 ms 다.

---

## 15. 성능 사고 기록 — 자식 연결의 O(N²)

첫 측정에서 `C:\Windows` 가 **15분을 넘겨 완주하지 못했다.** 원인은 순회 엔진이
자식을 추가할 때마다 형제 연결 목록을 처음부터 끝까지 훑은 것이었다.
`WinSxS` 처럼 직속 자식이 수만 개인 디렉터리에서 이 비용이 제곱으로 커진다.

직전 자식 인덱스를 커서로 들고 다니게 고쳐 O(1) 로 만들었다.

| | 수정 전 | 수정 후 |
|---|---|---|
| `C:\Windows` | 15분+ (미완주) | 41.9초 |

교훈 두 가지.

1. 평면 배열 + 연결 리스트에서 "목록 끝에 붙이기"는 커서 없이 안전하지 않다.
   같은 형태가 `merge.ts` 의 `appendChild` 에도 남아 있으나, 그쪽은 루트의 직속
   자식(수십 개)에만 쓰이므로 문제가 되지 않는다.
2. **합성 테스트 트리로는 잡히지 않는 종류의 결함이다.** 픽스처의 자식은 몇 개뿐이라
   제곱 비용이 드러나지 않는다. 실제 드라이브에서 돌려봐야만 보였다.

---

## 16. 설계 사고 기록 — 진행률 콜백의 초기화 전 접근

`scan:start` 핸들러가 진행률 콜백 안에서 `run.sessionId` 를 참조했는데,
`startScan` 은 **반환하기 전에** 첫 진행률을 발생시킨다. TDZ 위반으로
실제 앱의 모든 검사가 조용히 실패했다.

단위 테스트로는 잡히지 않았다 — 테스트는 `startScan` 의 반환값을 받은 뒤에야
콜백을 쓰기 때문이다. 실제 IPC 배선을 통과시켜야만 드러나는 종류였다.

`onProgress` 페이로드가 `sessionId` 를 직접 싣도록 고치고 회귀 테스트를 넣었다.
"호출자가 반환값을 콜백에서 참조하게 만들지 말 것"이 이 API 의 계약이 되었다.
