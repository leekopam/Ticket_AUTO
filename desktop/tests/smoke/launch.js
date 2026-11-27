'use strict';
// 스모크 공용 실행: 기본은 개발 실행, TICKET_AUTO_PACKAGED=1이면 설치본(dist/win-unpacked)으로 같은 검사를 돌린다.
const { _electron: electron } = require('@playwright/test');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..', '..');
const PACKAGED_EXE = path.join(APP_DIR, 'dist', 'win-unpacked', 'Ticket_AUTO.exe');

function launchApp() {
  return process.env.TICKET_AUTO_PACKAGED === '1'
    ? electron.launch({ executablePath: PACKAGED_EXE })
    : electron.launch({ args: [APP_DIR] });
}

module.exports = { launchApp, APP_DIR };
