import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_SCRIPT = path.join(__dirname, 'server.mjs');
const LOG_FILE = path.join(__dirname, 'studio.log');
const PORT = Number(process.env.STUDIO_PORT || 3847);
const URL = `http://127.0.0.1:${PORT}`;

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${URL}/api/health`, { timeout: 600 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureServer() {
  if (await checkHealth()) return;

  const logFd = fs.openSync(LOG_FILE, 'w');
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    windowsHide: true,
    env: { ...process.env, STUDIO_PORT: String(PORT) },
  });
  child.unref();
  fs.closeSync(logFd);

  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 120));
    if (await checkHealth()) return;
  }
  throw new Error(`Studio 后台服务未能在预期时间内就绪，请查看日志: ${LOG_FILE}`);
}

function openAppWindow() {
  const edgeCandidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const edge = edgeCandidates.find((p) => fs.existsSync(p));
  if (edge) {
    const appProc = spawn(edge, [`--app=${URL}`, '--window-size=1520,940'], {
      detached: true,
      stdio: 'ignore',
    });
    appProc.unref();
    return;
  }
  const fallback = spawn('cmd.exe', ['/c', 'start', '', URL], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  fallback.unref();
}

try {
  await ensureServer();
  openAppWindow();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
