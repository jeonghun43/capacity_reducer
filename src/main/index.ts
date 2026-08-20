import { app, BrowserWindow } from 'electron';
import { registerIpcHandlers } from './ipc/handlers';
import { createMainWindow } from './window';

// Windows 알림·작업 표시줄 그룹화용 식별자
app.setAppUserModelId('com.reduce-capacity.app');

let mainWindow: BrowserWindow | null = null;

// 단일 인스턴스만 허용한다. 두 인스턴스가 같은 캐시 파일을 동시에 쓰면
// 검사 결과가 깨질 수 있다 (plan §9.1).
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    // 핸들러를 창보다 먼저 등록한다. 렌더러는 뜨자마자 기본 대상과
    // 캐시를 물어보므로(T034), 그때 채널이 없으면 빈 화면이 된다.
    registerIpcHandlers(() => mainWindow);

    mainWindow = createMainWindow();
    mainWindow.on('closed', () => {
      mainWindow = null;
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
