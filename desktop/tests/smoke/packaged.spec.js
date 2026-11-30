'use strict';
// 설치본(dist/win-unpacked) 스모크: npm run dist 뒤에만 실행된다.
const { test, expect, _electron: electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EXE = path.join(__dirname, '..', '..', 'dist', 'win-unpacked', 'Ticket_AUTO.exe');

function backendCount(parentPid) {
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'ticket_backend.exe' -and $_.ParentProcessId -eq ${parentPid} }).Count`;
  return Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim());
}

test.skip(!fs.existsSync(EXE), '설치본이 없으면 건너뜀(npm run dist 먼저)');

test('설치본이 내장 백엔드로 시작하고 닫으면 백엔드도 끝난다', async () => {
  const startedAt = Date.now();
  // 데이터 폴더는 빌드 폴더 밖이어야 재빌드·업데이트 때 명단·기록이 남는다(TICKET_AUTO_DATA_DIR로 임시 폴더 지정)
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-auto-packaged-'));
  // 새 빌드 폴더에는 .runtime이 없으므로, 실행 뒤에도 생기지 않아야 한다
  const bundledRuntime = path.join(path.dirname(EXE), 'resources', 'backend', '.runtime');
  const app = await electron.launch({ executablePath: EXE, env: { ...process.env, TICKET_AUTO_DATA_DIR: dataDir } });
  const page = await app.firstWindow();
  const mainPid = await app.evaluate(() => process.pid);
  await expect(page.locator('[data-operation-state]')).toHaveText('중지됨', { timeout: 60000 });
  console.log(`startup-ms=${Date.now() - startedAt}`); // 측정 기록용(docs/perf/baseline.md)
  expect(backendCount(mainPid)).toBe(1);
  expect(fs.existsSync(path.join(dataDir, '.runtime', 'app.log'))).toBe(true);
  expect(fs.existsSync(path.join(dataDir, '.runtime', 'desktop.log'))).toBe(true);
  expect(fs.existsSync(bundledRuntime)).toBe(false);
  await app.close();
  await expect.poll(() => backendCount(mainPid), { timeout: 20000 }).toBe(0);
});
