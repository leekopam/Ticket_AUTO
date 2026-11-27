'use strict';
// 설치본(dist/win-unpacked) 스모크: npm run dist 뒤에만 실행된다.
const { test, expect, _electron: electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const EXE = path.join(__dirname, '..', '..', 'dist', 'win-unpacked', 'Ticket_AUTO.exe');

function backendCount(parentPid) {
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'ticket_backend.exe' -and $_.ParentProcessId -eq ${parentPid} }).Count`;
  return Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim());
}

test.skip(!fs.existsSync(EXE), '설치본이 없으면 건너뜀(npm run dist 먼저)');

test('설치본이 내장 백엔드로 시작하고 닫으면 백엔드도 끝난다', async () => {
  const startedAt = Date.now();
  const app = await electron.launch({ executablePath: EXE });
  const page = await app.firstWindow();
  const mainPid = await app.evaluate(() => process.pid);
  await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 60000 });
  console.log(`startup-ms=${Date.now() - startedAt}`); // 측정 기록용(docs/perf/baseline.md)
  expect(backendCount(mainPid)).toBe(1);
  await app.close();
  await expect.poll(() => backendCount(mainPid), { timeout: 20000 }).toBe(0);
});
