'use strict';
// 스모크 공용 실행: 기본은 개발 실행, TICKET_AUTO_PACKAGED=1이면 설치본(dist/win-unpacked)으로 같은 검사를 돌린다.
// 설치본은 데이터를 %APPDATA%에 두므로, 실제 운영 데이터를 건드리지 않게 실행마다 임시 데이터 폴더를 쓴다.
const { _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..', '..');
const PACKAGED_EXE = path.join(APP_DIR, 'dist', 'win-unpacked', 'Ticket_AUTO.exe');

// dataDir: 설치본에 미리 채운 데이터 폴더를 쓸 때(합성 명단 등). 없으면 빈 임시 폴더.
function launchApp({ dataDir } = {}) {
  if (process.env.TICKET_AUTO_PACKAGED !== '1') return electron.launch({ args: [APP_DIR] });
  dataDir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-auto-smoke-'));
  return electron.launch({ executablePath: PACKAGED_EXE, env: { ...process.env, TICKET_AUTO_DATA_DIR: dataDir } });
}

module.exports = { launchApp, APP_DIR };
