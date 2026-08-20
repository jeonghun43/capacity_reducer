import { BrowserWindow, shell } from 'electron';
import { join } from 'node:path';

/**
 * 메인 창을 만든다.
 *
 * 보안 원칙 (plan §10.1):
 *  - 렌더러는 Node API 에 접근할 수 없다. 파일시스템 작업은 전부 IPC 를 거쳐
 *    main 프로세스에서만 수행된다.
 *  - preload 는 화이트리스트된 채널만 노출한다 (src/preload/index.ts).
 *  - 외부 탐색과 새 창 열기는 차단하고, 외부 링크는 기본 브라우저로 넘긴다.
 *
 * 권한 (FR-010): 승격 매니페스트를 넣지 않는다. 이 앱은 일반 사용자 권한으로
 * 실행되며, 읽을 수 없는 위치는 "확인 불가"로 표시하고 넘어간다 (FR-008).
 */
export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: '#1b1c1e',
    title: '디스크 용량 관리',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // 렌더러에서 원격 모듈 사용 금지
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
    },
  });

  // 첫 페인트가 끝난 뒤 보여줘서 흰 화면 깜빡임을 없앤다
  win.once('ready-to-show', () => win.show());

  hardenNavigation(win);

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

/**
 * 창이 앱 바깥으로 이동하거나 새 창을 여는 것을 차단한다.
 * 렌더러가 침해당하더라도 임의의 원격 페이지를 로드할 수 없게 하는 방어선이다.
 */
function hardenNavigation(win: BrowserWindow): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];

  win.webContents.on('will-navigate', (event, url) => {
    const isDevServer = devUrl !== undefined && url.startsWith(devUrl);
    const isLocalFile = url.startsWith('file://');
    if (!isDevServer && !isLocalFile) {
      event.preventDefault();
    }
  });

  // 새 창은 절대 열지 않는다. http/https 링크만 기본 브라우저로 넘긴다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // 렌더러가 권한 API(카메라·위치 등)를 요청할 일이 없다. 전부 거부한다.
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  // 웹뷰 붙이기 차단
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}
