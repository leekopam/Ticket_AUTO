'use strict';
// Electron main: 창·단일 실행·앱 전용 프로토콜·백엔드 수명주기. 설계: docs/tasks/electron-architecture.md
const { app, BrowserWindow, ipcMain, net, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BackendProcess, resolveBackendCommand } = require('./backend-process');
const { resolveRendererFile } = require('./renderer-files');

const APP_SCHEME = 'app';
const APP_HOST = 'ticket';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const RENDERER_ROOT = path.join(__dirname, '..', 'renderer');
const PROJECT_ROOT = path.join(__dirname, '..', '..');
const AUTO_RESTART_LIMIT = 1;
const WINDOW = { width: 1280, height: 800, minWidth: 1024, minHeight: 700 };

// 앱 준비 전에 등록해야 상대 경로·fetch·동적 import가 동작한다.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow = null;
let backend = null;
let connection = null;
let restartCount = 0;
let quitting = false;

function logPath() {
  // 백엔드 로그(.runtime/app.log)와 같은 폴더에 남긴다. 설치본은 빌드 폴더 밖 데이터 폴더(project_paths.py와 같은 규칙).
  const dataRoot = process.env.TICKET_AUTO_DATA_DIR || path.join(app.getPath('appData'), 'Ticket_AUTO');
  const dir = app.isPackaged ? path.join(dataRoot, '.runtime') : path.join(PROJECT_ROOT, '.runtime');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'desktop.log');
}

function log(source, message) {
  const line = `${new Date().toISOString()} [${source}] ${message}\n`;
  try { fs.appendFileSync(logPath(), line, 'utf8'); } catch { process.stderr.write(line); }
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

async function startBackend() {
  const spec = resolveBackendCommand({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, projectRoot: PROJECT_ROOT });
  backend = new BackendProcess({ ...spec, log, onUnexpectedExit: handleBackendExit });
  connection = await backend.start();
  sendToRenderer('backend:status', { state: 'ready' });
}

async function handleBackendExit(code) {
  if (quitting) return;
  connection = null;
  if (restartCount >= AUTO_RESTART_LIMIT) {
    sendToRenderer('backend:status', { state: 'failed', message: `백엔드가 다시 종료되었습니다(코드 ${code}). 앱을 다시 시작해 주세요.` });
    return;
  }
  restartCount += 1;
  sendToRenderer('backend:status', { state: 'restarting' });
  try {
    await startBackend();
  } catch (error) {
    log('main', `백엔드 재시작 실패: ${error.message}`);
    sendToRenderer('backend:status', { state: 'failed', message: error.message });
  }
}

function isSafeSender(event) {
  return Boolean(mainWindow) && event.sender === mainWindow.webContents && event.senderFrame?.url.startsWith(`${APP_ORIGIN}/`);
}

function registerIpc() {
  ipcMain.handle('backend:connection', (event) => {
    if (!isSafeSender(event)) throw new Error('허용되지 않은 요청입니다.');
    return connection;
  });
  ipcMain.handle('backend:retry', async (event) => {
    if (!isSafeSender(event)) throw new Error('허용되지 않은 요청입니다.');
    restartCount = 0;
    if (backend) await backend.stop();
    await startBackend();
    return connection;
  });
  ipcMain.on('log:renderer', (event, message) => {
    if (isSafeSender(event)) log('renderer', String(message).slice(0, 2000));
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    ...WINDOW,
    show: false,
    title: 'Ticket_AUTO',
    backgroundColor: '#F1F3F6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // 스캔 효과음은 클릭 없이 재생된다(화면 Web Audio 재생기)
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  mainWindow.removeMenu();
  const { webContents } = mainWindow;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event, url) => { if (!url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault(); });
  webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, (request) => {
    const file = resolveRendererFile(RENDERER_ROOT, request.url, APP_HOST);
    if (!file) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    registerAppProtocol();
    registerIpc();
    createWindow();
    try {
      await startBackend();
    } catch (error) {
      log('main', `백엔드 시작 실패: ${error.message}`);
      sendToRenderer('backend:status', { state: 'failed', message: error.message });
    }
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (event) => {
    if (quitting || !backend) return;
    event.preventDefault();
    quitting = true;
    backend.stop().finally(() => app.quit());
  });
}
