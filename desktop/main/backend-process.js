'use strict';
// Python 백엔드 실행·준비 대기·감시·종료. 계약: docs/contracts/local-api.md
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const readline = require('node:readline');

const READY_TIMEOUT_MS = 20000;
const SHUTDOWN_GRACE_MS = 5000;
const TOKEN_ENV = 'TICKET_AUTO_LOCAL_TOKEN';
const READY_PATTERN = /^READY (\d+)$/;

/** 개발 실행은 저장소 .venv의 Python, 설치본은 resources/backend의 실행 파일을 쓴다. */
function resolveBackendCommand({ isPackaged, resourcesPath, projectRoot }) {
  if (isPackaged) {
    return { command: path.join(resourcesPath, 'backend', 'ticket_backend.exe'), args: [], cwd: path.join(resourcesPath, 'backend') };
  }
  const python = process.env.TICKET_AUTO_PYTHON || path.join(projectRoot, '.venv', 'Scripts', 'python.exe');
  return { command: python, args: ['-m', 'backend.app'], cwd: projectRoot };
}

/** 첫 줄이 `READY <port>`가 될 때까지 기다린다. 시간 초과·조기 종료는 오류. */
function waitForReady(child, timeoutMs = READY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const lines = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(new Error(`백엔드가 ${timeoutMs / 1000}초 안에 준비되지 않았습니다.`)), timeoutMs);
    function finish(error, port) {
      clearTimeout(timer);
      lines.removeAllListeners('line');
      child.removeListener('exit', onExit);
      if (error) reject(error); else resolve(port);
    }
    function onExit(code) { finish(new Error(`백엔드가 준비 전에 종료되었습니다(코드 ${code}).`)); }
    lines.on('line', (line) => {
      const match = READY_PATTERN.exec(line.trim());
      if (match) finish(null, Number(match[1]));
    });
    child.once('exit', onExit);
  });
}

/** Windows에서 Node kill()은 손자(Playwright Chromium)를 남기므로 트리째 끝낸다. */
function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 종료 */ }
      resolve();
      return;
    }
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
  });
}

class BackendProcess {
  constructor({ command, args, cwd, log, onUnexpectedExit }) {
    this.spec = { command, args, cwd };
    this.log = log;
    this.onUnexpectedExit = onUnexpectedExit;
    this.token = crypto.randomBytes(32).toString('hex');
    this.child = null;
    this.port = null;
    this.stopping = false;
  }

  get baseUrl() { return `http://127.0.0.1:${this.port}`; }

  async start() {
    this.stopping = false;
    const child = spawn(this.spec.command, this.spec.args, {
      cwd: this.spec.cwd,
      env: { ...process.env, [TOKEN_ENV]: this.token, PYTHONIOENCODING: 'utf-8' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => this.log('backend', chunk.trimEnd()));
    child.once('exit', (code, signal) => {
      this.log('main', `백엔드 종료 code=${code} signal=${signal}`);
      if (this.child === child) this.child = null;
      if (!this.stopping) this.onUnexpectedExit(code);
    });
    this.port = await waitForReady(child);
    await this.checkHealth();
    this.log('main', `백엔드 준비 완료 port=${this.port}`);
    return { port: this.port, token: this.token };
  }

  async checkHealth() {
    const response = await fetch(`${this.baseUrl}/local/v1/system/health`, { headers: { Authorization: `Bearer ${this.token}` } });
    if (!response.ok) throw new Error(`백엔드 상태 확인 실패(HTTP ${response.status})`);
  }

  /** 정상 종료 요청 → 최대 5초 대기 → 남으면 트리 강제 종료. */
  async stop() {
    const child = this.child;
    this.stopping = true;
    if (!child) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      await fetch(`${this.baseUrl}/local/v1/system/shutdown`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(SHUTDOWN_GRACE_MS),
      });
    } catch (error) {
      this.log('main', `정상 종료 요청 실패: ${error.message}`);
    }
    const graceful = await Promise.race([exited.then(() => true), delay(SHUTDOWN_GRACE_MS).then(() => false)]);
    if (graceful) return;
    // 종료된 뒤에는 PID가 다른 프로그램에 재사용될 수 있으므로 살아 있을 때만 트리를 끝낸다.
    // 정상 종료 시 남은 자식(Chromium) 정리는 백엔드의 Job Object가 맡는다.
    this.log('main', '정상 종료 시간 초과로 강제 종료');
    await killProcessTree(child.pid);
  }
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

module.exports = { BackendProcess, resolveBackendCommand, waitForReady, killProcessTree, READY_TIMEOUT_MS };
