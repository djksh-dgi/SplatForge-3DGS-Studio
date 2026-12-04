import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { getSparseSummary, parseColmapSparseFull } from './lib/colmapParser.mjs';
import { inspectPlyHeader, packPlyForWebGL } from './lib/plyParser.mjs';
import {
  inspectScenePhotos,
  flattenSubfolders,
  sanitizeFilenames,
  downscaleSceneImages,
  restoreOriginalImages,
} from './lib/photoTools.mjs';
import {
  ensureSceneThumbnails,
  getOrBuildThumbnail,
  invalidateSceneThumbs,
  invalidateSingleThumb,
} from './lib/thumbCache.mjs';
import { buildSceneReport } from './lib/reportGenerator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const ROOT_DIR = process.env.SPLATFORGE_ROOT || path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
const COLMAP_HOME = path.join(ROOT_DIR, 'tools', 'colmap');
const COLMAP_EXE = path.join(COLMAP_HOME, 'bin', 'colmap.exe');
const BRUSH_EXE = path.join(ROOT_DIR, 'tools', 'brush', 'brush_app.exe');
const BRING_TO_FRONT_PS1 = path.join(__dirname, 'lib', 'bringToFront.ps1');

const PORT = Number(process.env.STUDIO_PORT || 3847);

let detectedGpuName = 'Vulkan GPU';
execFile(
  'powershell.exe',
  [
    '-NoProfile',
    '-Command',
    "(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name -and $_.Name -notmatch 'Basic Display|Virtual|Remote' } | Select-Object -ExpandProperty Name) -join '|'",
  ],
  { windowsHide: true, timeout: 5000 },
  (err, stdout) => {
    if (err || !stdout) return;
    const names = stdout.trim().split('|').map((s) => s.trim()).filter(Boolean);
    if (names.length === 0) return;
    // Prefer discrete GPU (RTX/GTX/RX/Arc) over integrated graphics when multiple exist
    const discrete = names.find((n) => /RTX|GTX|Radeon RX|GeForce|Arc\s+[AB]/i.test(n));
    detectedGpuName = discrete || names[0];
  }
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function isValidSceneName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_-]+$/.test(name);
}

function isValidRunId(runId) {
  return typeof runId === 'string' && (runId === 'default' || /^[A-Za-z0-9_.-]+$/.test(runId));
}

function safeResolve(baseDir, ...segments) {
  const target = path.resolve(baseDir, ...segments);
  const rel = path.relative(baseDir, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Access denied: invalid path');
  }
  return target;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('无效的 JSON 请求体');
    err.statusCode = 400;
    throw err;
  }
}

async function readBinaryBody(req, maxBytes = 64 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Uploaded file exceeds 64MB limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function getDiskInfo() {
  try {
    const stats = fs.statfsSync(ROOT_DIR);
    const totalBytes = Number(stats.blocks) * Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    return { totalBytes, freeBytes };
  } catch {
    return { totalBytes: 0, freeBytes: 0 };
  }
}

function scanRunDirectory(dirPath, runId) {
  if (!fs.existsSync(dirPath)) return null;

  const metaPath = path.join(dirPath, 'run_meta.json');
  let meta = null;
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      meta = null;
    }
  }

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const checkpoints = [];
  const evalFolders = [];

  for (const e of entries) {
    if (e.isFile() && e.name.toLowerCase().endsWith('.ply')) {
      const full = path.join(dirPath, e.name);
      try {
        const info = inspectPlyHeader(full);
        const stepMatch = e.name.match(/(\d+)/);
        checkpoints.push({
          fileName: e.name,
          step: stepMatch ? parseInt(stepMatch[1], 10) : null,
          vertexCount: info.vertexCount,
          shDegree: info.shDegree,
          sizeBytes: info.sizeBytes,
          mtimeMs: info.mtimeMs,
        });
      } catch {
        // Ignore partial or invalid PLY
      }
    } else if (e.isDirectory() && e.name.startsWith('eval_')) {
      const stepMatch = e.name.match(/^eval_(\d+)$/);
      const evalDir = path.join(dirPath, e.name);
      const imgs = fs
        .readdirSync(evalDir, { withFileTypes: true })
        .filter((f) => f.isFile() && /\.(png|jpg|jpeg)$/i.test(f.name))
        .map((f) => f.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (imgs.length > 0) {
        evalFolders.push({
          folder: e.name,
          step: stepMatch ? parseInt(stepMatch[1], 10) : null,
          images: imgs,
        });
      }
    }
  }

  checkpoints.sort((a, b) => (a.step ?? 0) - (b.step ?? 0));
  evalFolders.sort((a, b) => (a.step ?? 0) - (b.step ?? 0));

  if (checkpoints.length === 0 && !meta && evalFolders.length === 0) return null;

  const evalHistory = meta?.evalHistory || [];
  let bestEval = meta?.bestEval || null;
  if (!bestEval && evalHistory.length > 0) {
    bestEval = evalHistory.reduce((best, cur) => (!best || cur.psnr > best.psnr ? cur : best), null);
  }

  // Match eval scores onto checkpoints if step matches
  const evalByStep = new Map(evalHistory.map((ev) => [ev.step, ev]));
  for (const ck of checkpoints) {
    if (ck.step !== null && evalByStep.has(ck.step)) {
      const ev = evalByStep.get(ck.step);
      ck.psnr = ev.psnr;
      ck.ssim = ev.ssim;
    }
  }

  return {
    id: runId,
    label: meta?.label || (runId === 'default' ? '标准输出目录' : runId),
    createdAt: meta?.createdAt || (checkpoints[0]?.mtimeMs ? new Date(checkpoints[0].mtimeMs).toISOString() : null),
    durationSec: meta?.durationSec || null,
    adapter: meta?.adapter || null,
    config: meta?.config || null,
    datasetViews: meta?.datasetViews || null,
    evalHistory,
    splatHistory: meta?.splatHistory || [],
    bestEval,
    checkpoints,
    evalFolders,
    outputPath: dirPath,
  };
}

function getSceneOutputs(sceneName) {
  const baseOut = safeResolve(OUTPUT_DIR, sceneName);
  const runs = [];

  if (fs.existsSync(baseOut)) {
    const defaultRun = scanRunDirectory(baseOut, 'default');
    if (defaultRun) runs.push(defaultRun);

    const runsRoot = path.join(baseOut, 'runs');
    if (fs.existsSync(runsRoot)) {
      for (const entry of fs.readdirSync(runsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const r = scanRunDirectory(path.join(runsRoot, entry.name), entry.name);
        if (r) runs.push(r);
      }
    }
  }

  runs.sort((a, b) => {
    if (a.id === 'default') return -1;
    if (b.id === 'default') return 1;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });

  return runs;
}

function calcDirSizeBytes(dirPath) {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;
  try {
    const stack = [dirPath];
    while (stack.length) {
      const cur = stack.pop();
      for (const e of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) {
          try { total += fs.statSync(full).size; } catch { /* ignore */ }
        }
      }
    }
  } catch { /* ignore */ }
  return total;
}

function listAllScenes() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const entries = fs.readdirSync(DATA_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());

  const scenes = [];
  for (const d of entries) {
    const name = d.name;
    const sceneDir = path.join(DATA_DIR, name);
    const imgDir = path.join(sceneDir, 'images');
    let photoFiles = [];
    if (fs.existsSync(imgDir)) {
      photoFiles = fs
        .readdirSync(imgDir, { withFileTypes: true })
        .filter((f) => f.isFile() && /\.(jpg|jpeg|png)$/i.test(f.name))
        .map((f) => f.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    }

    const sparseZero = path.join(sceneDir, 'sparse', '0');
    let sparseSummary = null;
    try {
      sparseSummary = getSparseSummary(sparseZero);
    } catch {
      sparseSummary = null;
    }

    const runs = getSceneOutputs(name);
    const totalPlys = runs.reduce((acc, r) => acc + r.checkpoints.length, 0);
    let peakPsnr = null;
    for (const r of runs) {
      if (r.bestEval && (peakPsnr === null || r.bestEval.psnr > peakPsnr)) {
        peakPsnr = r.bestEval.psnr;
      }
    }

    const stat = fs.statSync(sceneDir);
    let coverVer = Math.round(stat.mtimeMs);
    if (photoFiles.length > 0) {
      try {
        coverVer = Math.round(fs.statSync(path.join(imgDir, photoFiles[0])).mtimeMs);
      } catch {
        // fallback to sceneDir mtime
      }
    }
    const diskBytes = calcDirSizeBytes(sceneDir) + calcDirSizeBytes(path.join(OUTPUT_DIR, name));
    scenes.push({
      name,
      photoCount: photoFiles.length,
      coverImage: photoFiles.length > 0 ? `/api/scenes/${encodeURIComponent(name)}/thumb/${encodeURIComponent(photoFiles[0])}?v=${coverVer}` : null,
      hasSparse: Boolean(sparseSummary),
      sparseSummary,
      runCount: runs.length,
      plyCount: totalPlys,
      peakPsnr,
      diskBytes,
      mtimeMs: stat.mtimeMs,
    });
  }

  scenes.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return scenes;
}

// =====================================================================
// SSE & Active Job Orchestration
// =====================================================================
const sseClients = new Set();

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

let activeJob = null;
let activeQueue = null;

function emitQueueState() {
  if (!activeQueue) {
    broadcast('queue:state', { active: false, items: [] });
    return;
  }
  broadcast('queue:state', {
    active: activeQueue.active,
    scene: activeQueue.scene,
    suiteName: activeQueue.suiteName,
    currentIndex: activeQueue.currentIndex,
    total: activeQueue.items.length,
    items: activeQueue.items.map((it) => ({
      runId: it.runId,
      label: it.label,
      status: it.status,
      bestPsnr: it.bestPsnr ?? null,
      error: it.error || null,
    })),
  });
}

async function runAblationQueue({ scene, suiteName, items }) {
  activeQueue = {
    active: true,
    cancelled: false,
    scene,
    suiteName: suiteName || '消融队列',
    currentIndex: 0,
    items: items.map((it, idx) => ({
      runId: isValidRunId(it.runId) ? it.runId : `ablation_${idx + 1}`,
      label: it.label || it.runId || `实验 ${idx + 1}`,
      brushConfig: { ...it.brushConfig, runId: it.runId, label: it.label || it.runId },
      status: 'pending',
      bestPsnr: null,
      error: null,
    })),
  };
  emitQueueState();

  for (let i = 0; i < activeQueue.items.length; i++) {
    if (activeQueue.cancelled) {
      activeQueue.items[i].status = 'cancelled';
      continue;
    }
    activeQueue.currentIndex = i;
    const item = activeQueue.items[i];
    item.status = 'running';
    emitQueueState();

    await startPipelineJob({
      scene,
      mode: 'brush',
      colmapConfig: {},
      brushConfig: item.brushConfig,
    });

    if (activeJob?.status === 'completed') {
      item.status = 'completed';
      item.bestPsnr = activeJob.bestEval?.psnr ?? null;
    } else if (activeJob?.status === 'cancelled' || activeQueue.cancelled) {
      item.status = 'cancelled';
      activeQueue.cancelled = true;
    } else {
      item.status = 'failed';
      item.error = activeJob?.error || '执行失败';
    }
    emitQueueState();
  }

  activeQueue.active = false;
  emitQueueState();
  broadcast('queue:completed', {
    scene,
    suiteName: activeQueue.suiteName,
    completedCount: activeQueue.items.filter((x) => x.status === 'completed').length,
    total: activeQueue.items.length,
  });
}

function pushJobLog(stream, text) {
  if (!activeJob) return;
  const line = { ts: Date.now(), stream, text };
  activeJob.logs.push(line);
  if (activeJob.logs.length > 1500) activeJob.logs.shift();
  broadcast('job:log', line);
}

function emitJobState() {
  if (!activeJob) {
    broadcast('job:state', { status: 'idle' });
    return;
  }
  const { child, ...snapshot } = activeJob;
  broadcast('job:state', snapshot);
}

function runCommandAsync(exe, args, { env = process.env, cwd = ROOT_DIR, onLine }) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true });
    if (activeJob) activeJob.child = child;

    let bufOut = '';
    let bufErr = '';

    const feed = (chunk, isErr) => {
      const str = chunk.toString('utf8');
      if (isErr) bufErr += str;
      else bufOut += str;
      let buf = isErr ? bufErr : bufOut;
      const lines = buf.split(/\r?\n|\r/);
      const rem = lines.pop() ?? '';
      if (isErr) bufErr = rem;
      else bufOut = rem;
      for (const l of lines) {
        if (l.trim()) onLine(l, isErr ? 'stderr' : 'stdout');
      }
    };

    child.stdout.on('data', (c) => feed(c, false));
    child.stderr.on('data', (c) => feed(c, true));

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (bufOut.trim()) onLine(bufOut.trim(), 'stdout');
      if (bufErr.trim()) onLine(bufErr.trim(), 'stderr');
      if (activeJob && activeJob.cancelled) {
        return reject(new Error('任务已手动中止'));
      }
      if (code === 0) resolve();
      else reject(new Error(`进程退出码 ${code}`));
    });
  });
}

async function startPipelineJob({ scene, mode, colmapConfig, brushConfig }) {
  if (activeJob && activeJob.status === 'running') {
    throw new Error('当前已有任务正在运行，请等待完成或先停止当前任务');
  }
  if (!isValidSceneName(scene)) throw new Error('场景名称不合法');
  const sceneDir = safeResolve(DATA_DIR, scene);
  if (!fs.existsSync(path.join(sceneDir, 'images'))) {
    throw new Error(`找不到场景照片目录: ${sceneDir}\\images`);
  }

  const runBrush = mode === 'brush' || mode === 'full';
  const runColmap = mode === 'colmap' || mode === 'full';
  if (!runBrush && !runColmap) throw new Error('未知运行模式');

  const runIdRaw = (brushConfig?.runId || 'default').trim();
  const runId = isValidRunId(runIdRaw) ? runIdRaw : `run_${Date.now()}`;
  const outDir =
    runId === 'default'
      ? safeResolve(OUTPUT_DIR, scene)
      : safeResolve(OUTPUT_DIR, scene, 'runs', runId);

  const totalSteps = Math.max(200, Number(brushConfig?.totalSteps || 10000));

  activeJob = {
    id: `job_${Date.now()}`,
    scene,
    mode,
    runId,
    runLabel: brushConfig?.label || (runId === 'default' ? '标准运行' : runId),
    outDir,
    status: 'running',
    cancelled: false,
    startedAt: Date.now(),
    phase: runColmap ? 'colmap_extract' : 'brush_init',
    phaseLabel: runColmap ? 'COLMAP [1/3] 特征提取' : 'Brush 初始化 GPU 引擎',
    subProgress: 0,
    step: 0,
    totalSteps,
    splats: 0,
    itPerSec: 0,
    etaSec: null,
    adapter: `${detectedGpuName} · Vulkan`,
    datasetViews: null,
    colmapStats: null,
    evalHistory: [],
    splatHistory: [],
    bestEval: null,
    logs: [],
    error: null,
    child: null,
  };

  emitJobState();

  const heartbeat = setInterval(() => {
    if (!activeJob || activeJob.status !== 'running') {
      clearInterval(heartbeat);
      return;
    }
    emitJobState();
  }, 1000);

  try {
    // ------------------------------------------------------------------
    // STAGE 1: COLMAP SfM
    // ------------------------------------------------------------------
    if (runColmap) {
      if (!fs.existsSync(COLMAP_EXE)) throw new Error(`找不到 COLMAP: ${COLMAP_EXE}`);
      const imgDir = path.join(sceneDir, 'images');
      const dbPath = path.join(sceneDir, 'database.db');
      const sparseDir = path.join(sceneDir, 'sparse');

      const imgCount = fs
        .readdirSync(imgDir, { withFileTypes: true })
        .filter((f) => f.isFile() && /\.(jpg|jpeg|png)$/i.test(f.name)).length;
      if (imgCount === 0) throw new Error('images/ 目录中没有可用照片');

      const threads = Math.min(8, Math.max(1, Number(colmapConfig?.threads || 4)));
      const singleCam = colmapConfig?.singleCamera !== false ? '1' : '0';
      let matcher = colmapConfig?.matcher || 'auto';
      if (matcher === 'auto') matcher = imgCount > 60 ? 'seq' : 'exh';

      if (fs.existsSync(sparseDir)) fs.rmSync(sparseDir, { recursive: true, force: true });
      if (fs.existsSync(dbPath)) fs.rmSync(dbPath, { force: true });
      fs.mkdirSync(sparseDir, { recursive: true });

      pushJobLog('info', `>>> 开始 COLMAP SfM（照片 ${imgCount} 张，线程数 ${threads}，匹配器 ${matcher === 'seq' ? '顺序+回环' : '穷举'}）`);

      // 1/3 Feature extractor
      activeJob.phase = 'colmap_extract';
      activeJob.phaseLabel = 'COLMAP [1/3] SIFT 特征提取 (CPU)';
      activeJob.subProgress = 0;
      emitJobState();

      await runCommandAsync(
        COLMAP_EXE,
        [
          'feature_extractor',
          '--database_path', dbPath,
          '--image_path', imgDir,
          '--ImageReader.single_camera', singleCam,
          '--FeatureExtraction.use_gpu', '0',
          '--FeatureExtraction.num_threads', String(threads),
        ],
        {
          onLine: (line, st) => {
            pushJobLog(st, line);
            const m = line.match(/Processed file \[(\d+)\/(\d+)\]/i);
            if (m && activeJob) {
              activeJob.subProgress = Math.min(1, parseInt(m[1], 10) / Math.max(1, parseInt(m[2], 10)));
            }
          },
        }
      );

      // 2/3 Feature matcher
      activeJob.phase = 'colmap_match';
      activeJob.phaseLabel = matcher === 'seq' ? 'COLMAP [2/3] 顺序匹配 + 回环检测' : 'COLMAP [2/3] 穷举特征匹配';
      activeJob.subProgress = 0;
      emitJobState();

      const matcherCmd = matcher === 'seq' ? 'sequential_matcher' : 'exhaustive_matcher';
      const matcherArgs = [
        matcherCmd,
        '--database_path', dbPath,
        '--FeatureMatching.use_gpu', '0',
        '--FeatureMatching.num_threads', String(threads),
      ];
      if (matcher === 'seq') {
        matcherArgs.push('--SequentialMatching.overlap', '15', '--SequentialMatching.loop_detection', '1');
      }

      await runCommandAsync(COLMAP_EXE, matcherArgs, {
        onLine: (line, st) => {
          pushJobLog(st, line);
          const m = line.match(/(?:Matching block|Matching image) \[(\d+)\/(\d+)\]/i);
          if (m && activeJob) {
            activeJob.subProgress = Math.min(1, parseInt(m[1], 10) / Math.max(1, parseInt(m[2], 10)));
          }
        },
      });

      // 3/3 Mapper
      activeJob.phase = 'colmap_mapper';
      activeJob.phaseLabel = 'COLMAP [3/3] 增量式 SfM 位姿求解';
      activeJob.subProgress = 0;
      emitJobState();

      let regCount = 0;
      await runCommandAsync(
        COLMAP_EXE,
        [
          'mapper',
          '--database_path', dbPath,
          '--image_path', imgDir,
          '--output_path', sparseDir,
        ],
        {
          onLine: (line, st) => {
            pushJobLog(st, line);
            if (/Registering image #\d+/i.test(line) && activeJob) {
              regCount++;
              activeJob.subProgress = Math.min(0.95, regCount / Math.max(1, imgCount));
            }
          },
        }
      );

      const sparseZero = path.join(sparseDir, '0');
      const summary = getSparseSummary(sparseZero);
      if (!summary || summary.registeredImages === 0) {
        throw new Error('COLMAP 未能生成有效 sparse/0 模型（常见原因：照片模糊、背景反光/变色、重叠不足）');
      }
      activeJob.colmapStats = { ...summary, totalImages: imgCount };
      activeJob.subProgress = 1;
      pushJobLog(
        'info',
        `>>> COLMAP 完成：注册 ${summary.registeredImages}/${imgCount} 张（${((summary.registeredImages / imgCount) * 100).toFixed(1)}%），${summary.points3D} 个 3D 点，重投影误差 ${summary.meanReprojectionError.toFixed(3)} px`
      );
      emitJobState();
    }

    // ------------------------------------------------------------------
    // STAGE 2: Brush 3DGS Training
    // ------------------------------------------------------------------
    if (runBrush) {
      if (!fs.existsSync(BRUSH_EXE)) throw new Error(`找不到 Brush: ${BRUSH_EXE}`);
      const sparseZero = path.join(sceneDir, 'sparse', '0');
      if (!fs.existsSync(sparseZero)) {
        throw new Error('找不到 sparse/0 位姿文件，请先运行 COLMAP SfM');
      }

      if (!activeJob.colmapStats) {
        const imgCount = fs
          .readdirSync(path.join(sceneDir, 'images'), { withFileTypes: true })
          .filter((f) => f.isFile() && /\.(jpg|jpeg|png)$/i.test(f.name)).length;
        const summary = getSparseSummary(sparseZero);
        if (summary) activeJob.colmapStats = { ...summary, totalImages: imgCount };
      }

      fs.mkdirSync(outDir, { recursive: true });

      const shDegree = Math.min(3, Math.max(0, Number(brushConfig?.shDegree ?? 3)));
      const maxResolution = Math.max(240, Math.min(4096, Number(brushConfig?.maxResolution || 1920)));
      const maxSplats = Math.max(100000, Number(brushConfig?.maxSplats || 10000000));
      const exportEvery = Math.max(
        250,
        Number(brushConfig?.exportEvery || Math.max(500, Math.floor(totalSteps / 6)))
      );
      const evalSplitEvery = Math.max(0, Number(brushConfig?.evalSplitEvery ?? 8));
      const evalEvery = Math.max(100, Number(brushConfig?.evalEvery || (totalSteps <= 3000 ? 500 : 1000)));
      const evalSaveToDisk = brushConfig?.evalSaveToDisk !== false;
      const refineEvery = Math.max(50, Number(brushConfig?.refineEvery || 200));
      const growthStopIter = Math.max(0, Number(brushConfig?.growthStopIter ?? 15000));
      const ssimWeight = Number(brushConfig?.ssimWeight ?? 0.2);
      const seed = Number(brushConfig?.seed ?? 42);

      const args = [
        sceneDir,
        '--total-steps', String(totalSteps),
        '--export-path', outDir,
        '--export-every', String(exportEvery),
        '--eval-every', String(evalEvery),
        '--sh-degree', String(shDegree),
        '--max-resolution', String(maxResolution),
        '--max-splats', String(maxSplats),
        '--refine-every', String(refineEvery),
        '--growth-stop-iter', String(growthStopIter),
        '--ssim-weight', String(ssimWeight),
        '--seed', String(seed),
      ];
      if (evalSplitEvery > 0) args.push('--eval-split-every', String(evalSplitEvery));
      if (evalSaveToDisk) args.push('--eval-save-to-disk');

      activeJob.phase = 'brush_train';
      activeJob.phaseLabel = 'Brush Vulkan GPU 高斯训练中';
      activeJob.step = 0;
      activeJob.subProgress = 0;
      const brushStartTs = Date.now();
      emitJobState();

      pushJobLog('info', `>>> 启动 Brush 训练：${args.join(' ')}`);

      await runCommandAsync(BRUSH_EXE, args, {
        env: { ...process.env, RUST_LOG: 'info' },
        onLine: (line, st) => {
          // Suppress super noisy per-image load_scene_img lines in log panel while keeping important logs
          if (!line.includes('load_scene_img;')) {
            pushJobLog(st, line);
          }

          if (!activeJob) return;

          const adapterMatch = line.match(/AdapterInfo\s*\{\s*name:\s*"([^"]+)".*backend:\s*(\w+)/);
          if (adapterMatch) {
            activeJob.adapter = `${adapterMatch[1]} · ${adapterMatch[2]}`;
          }

          const dsMatch = line.match(/Loaded dataset with (\d+) training, (\d+) eval views/);
          if (dsMatch) {
            activeJob.datasetViews = {
              train: parseInt(dsMatch[1], 10),
              eval: parseInt(dsMatch[2], 10),
            };
          }

          const refineMatch = line.match(/Refine iter (\d+),\s*(\d+)\s*splats/);
          if (refineMatch) {
            const step = parseInt(refineMatch[1], 10);
            const splats = parseInt(refineMatch[2], 10);
            const elapsedSec = Math.max(0.5, (Date.now() - brushStartTs) / 1000);
            activeJob.step = Math.min(totalSteps, step);
            activeJob.splats = splats;
            activeJob.subProgress = Math.min(1, step / totalSteps);
            activeJob.itPerSec = step / elapsedSec;
            activeJob.etaSec = activeJob.itPerSec > 0 ? Math.max(0, (totalSteps - step) / activeJob.itPerSec) : null;
            activeJob.splatHistory.push({ step, splats });
          }

          const evalMatch = line.match(/Eval iter (\d+):\s*PSNR\s*([\d.]+),\s*ssim\s*([\d.]+)/i);
          if (evalMatch) {
            const step = parseInt(evalMatch[1], 10);
            const psnr = parseFloat(evalMatch[2]);
            const ssim = parseFloat(evalMatch[3]);
            const elapsedSec = Math.max(0.5, (Date.now() - brushStartTs) / 1000);
            activeJob.step = Math.min(totalSteps, Math.max(activeJob.step, step));
            activeJob.subProgress = Math.min(1, activeJob.step / totalSteps);
            activeJob.itPerSec = activeJob.step / elapsedSec;
            activeJob.etaSec = activeJob.itPerSec > 0 ? Math.max(0, (totalSteps - activeJob.step) / activeJob.itPerSec) : null;

            const point = { step, psnr, ssim, splats: activeJob.splats || null };
            activeJob.evalHistory.push(point);
            if (!activeJob.bestEval || psnr > activeJob.bestEval.psnr) {
              activeJob.bestEval = point;
            }
          }

          if (line.includes('Done training!')) {
            activeJob.step = totalSteps;
            activeJob.subProgress = 1;
            activeJob.etaSec = 0;
          }
        },
      });

      const durationSec = (Date.now() - brushStartTs) / 1000;
      const runMeta = {
        id: runId,
        label: activeJob.runLabel,
        scene,
        createdAt: new Date().toISOString(),
        durationSec,
        adapter: activeJob.adapter,
        datasetViews: activeJob.datasetViews,
        config: {
          totalSteps,
          shDegree,
          maxResolution,
          maxSplats,
          exportEvery,
          evalSplitEvery,
          evalEvery,
          evalSaveToDisk,
          refineEvery,
          growthStopIter,
          ssimWeight,
          seed,
        },
        evalHistory: activeJob.evalHistory,
        splatHistory: activeJob.splatHistory,
        bestEval: activeJob.bestEval,
      };
      fs.writeFileSync(path.join(outDir, 'run_meta.json'), JSON.stringify(runMeta, null, 2), 'utf8');
    }

    activeJob.status = 'completed';
    activeJob.phase = 'done';
    activeJob.phaseLabel = '全部任务已完成';
    activeJob.subProgress = 1;
    activeJob.etaSec = 0;
    activeJob.child = null;
    clearInterval(heartbeat);
    emitJobState();
    broadcast('job:completed', { scene, mode, runId });
  } catch (err) {
    clearInterval(heartbeat);
    if (activeJob) {
      activeJob.status = activeJob.cancelled ? 'cancelled' : 'failed';
      activeJob.error = err.message;
      activeJob.phaseLabel = activeJob.cancelled ? '任务已中止' : `失败: ${err.message}`;
      activeJob.child = null;
      pushJobLog('error', `[ERROR] ${err.message}`);
      emitJobState();
    }
  }
}

function stopActiveJob() {
  if (activeQueue && activeQueue.active) {
    activeQueue.cancelled = true;
  }
  if (!activeJob || activeJob.status !== 'running') {
    if (activeQueue && activeQueue.active) {
      activeQueue.active = false;
      emitQueueState();
      return true;
    }
    return false;
  }
  activeJob.cancelled = true;
  if (activeJob.child && activeJob.child.pid) {
    try {
      execFile('taskkill', ['/PID', String(activeJob.child.pid), '/T', '/F'], () => {});
    } catch {
      activeJob.child.kill('SIGKILL');
    }
  }
  emitQueueState();
  return true;
}

// =====================================================================
// Native Desktop Tool Launchers
// =====================================================================
function launchDetached(exe, args, env = process.env, { bringFront = false, cwd = ROOT_DIR } = {}) {
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    env,
    cwd,
    windowsHide: false,
  });
  child.unref();
  if (bringFront && child.pid && fs.existsSync(BRING_TO_FRONT_PS1)) {
    const helper = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BRING_TO_FRONT_PS1, '-TargetPid', String(child.pid)],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    helper.unref();
  }
  return child.pid;
}

// =====================================================================
// HTTP Router
// =====================================================================
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = decodeURIComponent(url.pathname);

    // SSE Telemetry stream
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('\n');
      sseClients.add(res);
      if (activeJob) {
        const { child, ...snapshot } = activeJob;
        res.write(`event: job:state\ndata: ${JSON.stringify(snapshot)}\n\n`);
      } else {
        res.write(`event: job:state\ndata: ${JSON.stringify({ status: 'idle' })}\n\n`);
      }
      if (activeQueue) {
        res.write(`event: queue:state\ndata: ${JSON.stringify({
          active: activeQueue.active,
          scene: activeQueue.scene,
          suiteName: activeQueue.suiteName,
          currentIndex: activeQueue.currentIndex,
          total: activeQueue.items.length,
          items: activeQueue.items.map((it) => ({
            runId: it.runId, label: it.label, status: it.status, bestPsnr: it.bestPsnr ?? null, error: it.error || null,
          })),
        })}\n\n`);
      }
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Health & System Hardware Info
    if (req.method === 'GET' && pathname === '/api/health') {
      const disk = getDiskInfo();
      return sendJson(res, 200, {
        ok: true,
        rootDir: ROOT_DIR,
        gpu: activeJob?.adapter || `${detectedGpuName} · Vulkan`,
        gpuShort: detectedGpuName.replace(/^AMD\s+|^NVIDIA\s+GeForce\s+/i, ''),
        cpu: os.cpus()[0]?.model || 'CPU',
        cpuThreads: os.cpus().length,
        ramTotalBytes: os.totalmem(),
        ramFreeBytes: os.freemem(),
        diskTotalBytes: disk.totalBytes,
        diskFreeBytes: disk.freeBytes,
        colmapAvailable: fs.existsSync(COLMAP_EXE),
        brushAvailable: fs.existsSync(BRUSH_EXE),
        activeJob: activeJob
          ? (() => {
              const { child, ...s } = activeJob;
              return s;
            })()
          : null,
      });
    }

    // Scenes List
    if (req.method === 'GET' && pathname === '/api/scenes') {
      return sendJson(res, 200, { scenes: listAllScenes() });
    }

    // Create New Scene
    if (req.method === 'POST' && pathname === '/api/scenes') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!isValidSceneName(name)) {
        return sendError(res, 400, '场景名称只能包含英文字母、数字、下划线(_)和短横线(-)，不能含中文或空格。');
      }
      const sceneDir = safeResolve(DATA_DIR, name);
      if (fs.existsSync(sceneDir)) {
        return sendError(res, 409, `场景 "${name}" 已存在。`);
      }
      const imgDir = path.join(sceneDir, 'images');
      fs.mkdirSync(imgDir, { recursive: true });
      return sendJson(res, 201, { name, sceneDir, imgDir });
    }

    // Upload Photo to Scene
    const uploadMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/upload$/);
    if (req.method === 'POST' && uploadMatch) {
      const sceneName = uploadMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const rawFileName = decodeURIComponent(req.headers['x-file-name'] || 'upload.jpg');
      const baseName = path.basename(rawFileName).replace(/[<>:"/\\|?*]/g, '_');
      const imgDir = safeResolve(DATA_DIR, sceneName, 'images');
      fs.mkdirSync(imgDir, { recursive: true });

      const data = await readBinaryBody(req);
      if (data.length === 0) return sendError(res, 400, '文件为空');

      const dest = safeResolve(imgDir, baseName);
      fs.writeFileSync(dest, data);
      invalidateSingleThumb(sceneName, baseName);
      return sendJson(res, 200, { saved: baseName, sizeBytes: data.length });
    }

    // Scene Photos Inspect (kicks off background thumbnail warm-up non-blocking)
    const photosMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/photos$/);
    if (req.method === 'GET' && photosMatch) {
      const sceneName = photosMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const sceneDir = safeResolve(DATA_DIR, sceneName);
      if (!fs.existsSync(sceneDir)) return sendError(res, 404, '场景不存在');
      ensureSceneThumbnails(sceneName, sceneDir).catch(() => {});
      return sendJson(res, 200, inspectScenePhotos(sceneDir));
    }

    // Scene Photos Auto-Fix / Resize / Restore
    const fixMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/photos\/fix$/);
    if (req.method === 'POST' && fixMatch) {
      const sceneName = fixMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const sceneDir = safeResolve(DATA_DIR, sceneName);
      if (!fs.existsSync(sceneDir)) return sendError(res, 404, '场景不存在');
      const body = await readJsonBody(req);

      let result = {};
      if (body.action === 'flatten') {
        result = flattenSubfolders(sceneDir);
      } else if (body.action === 'sanitizeNames') {
        result = sanitizeFilenames(sceneDir);
      } else if (body.action === 'downscale') {
        result = await downscaleSceneImages(sceneDir, body.maxEdge || 1600);
      } else if (body.action === 'restoreOriginals') {
        result = restoreOriginalImages(sceneDir);
      } else {
        return sendError(res, 400, '不支持的操作');
      }
      invalidateSceneThumbs(sceneName);
      ensureSceneThumbnails(sceneName, sceneDir).catch(() => {});
      return sendJson(res, 200, { ok: true, result, inspection: inspectScenePhotos(sceneDir) });
    }

    // Delete entire Scene (data + output + thumb cache)
    const delSceneMatch = pathname.match(/^\/api\/scenes\/([^/]+)$/);
    if (req.method === 'DELETE' && delSceneMatch) {
      const sceneName = delSceneMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      if ((activeJob && activeJob.status === 'running' && activeJob.scene === sceneName) || (activeQueue?.active && activeQueue.scene === sceneName)) {
        return sendError(res, 409, '该场景正在训练中，请先中止任务后再删除');
      }
      const sceneDir = safeResolve(DATA_DIR, sceneName);
      const sceneOutDir = safeResolve(OUTPUT_DIR, sceneName);
      if (!fs.existsSync(sceneDir) && !fs.existsSync(sceneOutDir)) {
        return sendError(res, 404, '场景不存在');
      }
      if (fs.existsSync(sceneDir)) fs.rmSync(sceneDir, { recursive: true, force: true });
      if (fs.existsSync(sceneOutDir)) fs.rmSync(sceneOutDir, { recursive: true, force: true });
      invalidateSceneThumbs(sceneName);
      return sendJson(res, 200, { ok: true, deleted: sceneName });
    }

    // Batch Delete Photos in Scene
    const batchDelMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/photos\/batch-delete$/);
    if (req.method === 'POST' && batchDelMatch) {
      const sceneName = batchDelMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const body = await readJsonBody(req);
      const files = Array.isArray(body.files) ? body.files : [];
      if (files.length === 0) return sendError(res, 400, '未选择任何照片');
      const imgDir = safeResolve(DATA_DIR, sceneName, 'images');
      let deletedCount = 0;
      for (const f of files) {
        if (typeof f !== 'string' || !f) continue;
        try {
          const target = safeResolve(imgDir, f);
          if (fs.existsSync(target) && fs.statSync(target).isFile()) {
            fs.unlinkSync(target);
            invalidateSingleThumb(sceneName, f);
            deletedCount++;
          }
        } catch { /* skip invalid */ }
      }
      return sendJson(res, 200, { ok: true, deletedCount });
    }

    // Delete an isolated ablation run directory (output/<scene>/runs/<runId>)
    const delRunMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/runs\/([^/]+)$/);
    if (req.method === 'DELETE' && delRunMatch) {
      const sceneName = delRunMatch[1];
      const runId = delRunMatch[2];
      if (!isValidSceneName(sceneName) || !isValidRunId(runId) || runId === 'default') {
        return sendError(res, 400, '仅支持删除独立消融批次（runs/<标签>）');
      }
      if (activeJob && activeJob.status === 'running' && activeJob.scene === sceneName && activeJob.runId === runId) {
        return sendError(res, 409, '该批次正在运行中，无法删除');
      }
      const runDir = safeResolve(OUTPUT_DIR, sceneName, 'runs', runId);
      if (!fs.existsSync(runDir)) return sendError(res, 404, '该运行批次不存在');
      fs.rmSync(runDir, { recursive: true, force: true });
      return sendJson(res, 200, { ok: true, deletedRun: runId });
    }

    // Delete single photo
    const delPhotoMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/photos\/(.+)$/);
    if (req.method === 'DELETE' && delPhotoMatch) {
      const sceneName = delPhotoMatch[1];
      const fileName = delPhotoMatch[2];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const imgDir = safeResolve(DATA_DIR, sceneName, 'images');
      const target = safeResolve(imgDir, fileName);
      if (!fs.existsSync(target)) return sendError(res, 404, '文件不存在');
      fs.unlinkSync(target);
      invalidateSingleThumb(sceneName, fileName);
      return sendJson(res, 200, { ok: true });
    }

    // Serve Fast 320px Cached Thumbnail
    const thumbMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/thumb\/(.+)$/);
    if (req.method === 'GET' && thumbMatch) {
      const sceneName = thumbMatch[1];
      const rel = thumbMatch[2];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const sceneDir = safeResolve(DATA_DIR, sceneName);
      const imgDir = safeResolve(sceneDir, 'images');
      safeResolve(imgDir, rel); // Validate traversal before building thumb
      const thumbFile = await getOrBuildThumbnail(sceneName, sceneDir, rel);
      if (!thumbFile || !fs.existsSync(thumbFile)) return sendError(res, 404, '图片不存在');
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      });
      fs.createReadStream(thumbFile).pipe(res);
      return;
    }

    // Serve Scene Photo
    const imgMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/image\/(.+)$/);
    if (req.method === 'GET' && imgMatch) {
      const sceneName = imgMatch[1];
      const rel = imgMatch[2];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const imgDir = safeResolve(DATA_DIR, sceneName, 'images');
      const filePath = safeResolve(imgDir, rel);
      if (!fs.existsSync(filePath)) return sendError(res, 404, '图片不存在');
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // Sparse COLMAP 3D Cloud & Camera Frustums
    const sparseMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/sparse$/);
    if (req.method === 'GET' && sparseMatch) {
      const sceneName = sparseMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const sparseZero = safeResolve(DATA_DIR, sceneName, 'sparse', '0');
      const parsed = parseColmapSparseFull(sparseZero);
      if (!parsed) return sendError(res, 404, '该场景尚未生成 sparse/0 位姿');
      return sendJson(res, 200, parsed);
    }

    // Scene Outputs & Runs
    const outputsMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/outputs$/);
    if (req.method === 'GET' && outputsMatch) {
      const sceneName = outputsMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      return sendJson(res, 200, { runs: getSceneOutputs(sceneName) });
    }

    // Report Generator
    const reportMatch = pathname.match(/^\/api\/scenes\/([^/]+)\/report$/);
    if (req.method === 'GET' && reportMatch) {
      const sceneName = reportMatch[1];
      if (!isValidSceneName(sceneName)) return sendError(res, 400, '无效场景名');
      const sceneDir = safeResolve(DATA_DIR, sceneName);
      if (!fs.existsSync(sceneDir)) return sendError(res, 404, '场景不存在');
      const photoSummary = inspectScenePhotos(sceneDir);
      let sparseSummary = null;
      try {
        sparseSummary = getSparseSummary(path.join(sceneDir, 'sparse', '0'));
      } catch {
        sparseSummary = null;
      }
      const runs = getSceneOutputs(sceneName);
      return sendJson(res, 200, buildSceneReport({ sceneName, photoSummary, sparseSummary, runs }));
    }

    // Binary Packed PLY for Built-in WebGL2 Viewport
    if (req.method === 'GET' && pathname === '/api/ply-preview') {
      const sceneName = url.searchParams.get('scene') || '';
      const runId = url.searchParams.get('run') || 'default';
      const fileName = url.searchParams.get('file') || '';
      const maxSplats = Math.min(2000000, Math.max(10000, Number(url.searchParams.get('maxSplats') || 350000)));
      if (!isValidSceneName(sceneName) || !isValidRunId(runId) || !fileName) {
        return sendError(res, 400, '参数错误');
      }
      const baseRunDir =
        runId === 'default'
          ? safeResolve(OUTPUT_DIR, sceneName)
          : safeResolve(OUTPUT_DIR, sceneName, 'runs', runId);
      const plyPath = safeResolve(baseRunDir, fileName);
      if (!fs.existsSync(plyPath)) return sendError(res, 404, '找不到 PLY 文件');

      const packed = packPlyForWebGL(plyPath, maxSplats);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': packed.length,
        'Cache-Control': 'no-store',
      });
      res.end(packed);
      return;
    }

    // Eval Rendered Image
    if (req.method === 'GET' && pathname === '/api/eval-image') {
      const sceneName = url.searchParams.get('scene') || '';
      const runId = url.searchParams.get('run') || 'default';
      const folder = url.searchParams.get('folder') || '';
      const fileName = url.searchParams.get('file') || '';
      if (!isValidSceneName(sceneName) || !isValidRunId(runId) || !folder || !fileName) {
        return sendError(res, 400, '参数错误');
      }
      const baseRunDir =
        runId === 'default'
          ? safeResolve(OUTPUT_DIR, sceneName)
          : safeResolve(OUTPUT_DIR, sceneName, 'runs', runId);
      const filePath = safeResolve(baseRunDir, folder, fileName);
      if (!fs.existsSync(filePath)) return sendError(res, 404, 'Eval 图像不存在');
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'image/png',
        'Cache-Control': 'public, max-age=3600',
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // Start Pipeline Job
    if (req.method === 'POST' && pathname === '/api/jobs/run') {
      const body = await readJsonBody(req);
      if (activeJob && activeJob.status === 'running') {
        return sendError(res, 409, '当前已有任务正在运行，请等待完成或先停止当前任务');
      }
      if (!isValidSceneName(body.scene)) {
        return sendError(res, 400, '场景名称不合法');
      }
      const sceneDirCheck = safeResolve(DATA_DIR, body.scene);
      if (!fs.existsSync(path.join(sceneDirCheck, 'images'))) {
        return sendError(res, 400, `找不到场景照片目录: ${sceneDirCheck}\\images`);
      }
      const reqMode = body.mode;
      if (reqMode !== 'full' && reqMode !== 'colmap' && reqMode !== 'brush') {
        return sendError(res, 400, '未知运行模式');
      }
      if (reqMode === 'brush' && !fs.existsSync(path.join(sceneDirCheck, 'sparse', '0'))) {
        return sendError(res, 400, '找不到 sparse/0 位姿文件，请先运行 COLMAP SfM');
      }

      // Fire and forget async runner (streams status over SSE)
      startPipelineJob(body).catch((err) => {
        console.error('Job start error:', err);
      });
      await new Promise((r) => setTimeout(r, 40));
      if (!activeJob) {
        return sendError(res, 400, '无法启动任务');
      }
      if (activeJob.status === 'failed' && activeJob.logs.length <= 1) {
        return sendError(res, 400, activeJob.error || '任务启动失败');
      }
      const { child, ...snapshot } = activeJob;
      return sendJson(res, 202, { ok: true, job: snapshot });
    }

    // Batch Ablation Queue Status & Start
    if (req.method === 'GET' && pathname === '/api/jobs/queue') {
      return sendJson(res, 200, activeQueue ? {
        active: activeQueue.active,
        scene: activeQueue.scene,
        suiteName: activeQueue.suiteName,
        currentIndex: activeQueue.currentIndex,
        total: activeQueue.items.length,
        items: activeQueue.items.map((it) => ({
          runId: it.runId, label: it.label, status: it.status, bestPsnr: it.bestPsnr ?? null, error: it.error || null,
        })),
      } : { active: false, items: [] });
    }

    if (req.method === 'POST' && pathname === '/api/jobs/queue') {
      const body = await readJsonBody(req);
      if ((activeJob && activeJob.status === 'running') || activeQueue?.active) {
        return sendError(res, 409, '当前已有训练或队列任务正在运行，请等待完成或先中止');
      }
      const scene = body.scene;
      const items = Array.isArray(body.items) ? body.items : [];
      if (!isValidSceneName(scene)) return sendError(res, 400, '场景名称不合法');
      if (items.length === 0 || items.length > 12) return sendError(res, 400, '队列任务数量须在 1–12 项之间');
      const sparseZero = safeResolve(DATA_DIR, scene, 'sparse', '0');
      if (!fs.existsSync(sparseZero)) {
        return sendError(res, 400, '找不到 sparse/0 位姿文件，请先完成 COLMAP SfM 位姿求解再运行消融队列');
      }
      runAblationQueue({ scene, suiteName: body.suiteName || '消融实验队列', items }).catch((err) => {
        console.error('Queue error:', err);
      });
      await new Promise((r) => setTimeout(r, 40));
      return sendJson(res, 202, { ok: true, total: items.length });
    }

    // Stop Pipeline Job
    if (req.method === 'POST' && pathname === '/api/jobs/stop') {
      const stopped = stopActiveJob();
      return sendJson(res, 200, { ok: stopped });
    }

    // Launch Native Brush Viewer
    if (req.method === 'POST' && pathname === '/api/launch/brush-viewer') {
      const body = await readJsonBody(req);
      const { scene, run = 'default', file } = body;
      if (!isValidSceneName(scene) || !isValidRunId(run) || !file) {
        return sendError(res, 400, '参数错误');
      }
      const baseRunDir =
        run === 'default'
          ? safeResolve(OUTPUT_DIR, scene)
          : safeResolve(OUTPUT_DIR, scene, 'runs', run);
      const plyPath = safeResolve(baseRunDir, file);
      if (!fs.existsSync(plyPath)) return sendError(res, 404, 'PLY 文件不存在');
      if (!fs.existsSync(BRUSH_EXE)) return sendError(res, 500, 'Brush 可执行文件不存在');

      launchDetached(BRUSH_EXE, [plyPath, '--with-viewer'], process.env, { bringFront: true });
      return sendJson(res, 200, { ok: true, path: plyPath });
    }

    // Launch Native COLMAP GUI
    if (req.method === 'POST' && pathname === '/api/launch/colmap-gui') {
      const body = await readJsonBody(req);
      const { scene } = body;
      if (!isValidSceneName(scene)) return sendError(res, 400, '无效场景名');
      const proj = safeResolve(DATA_DIR, scene);
      const sparseZero = path.join(proj, 'sparse', '0');
      if (!fs.existsSync(sparseZero)) return sendError(res, 404, '该场景尚无 sparse/0 位姿');

      const env = {
        ...process.env,
        PATH: `${path.join(COLMAP_HOME, 'bin')};${process.env.PATH || ''}`,
        QT_PLUGIN_PATH: `${path.join(COLMAP_HOME, 'plugins')};${process.env.QT_PLUGIN_PATH || ''}`,
      };
      const guiArgs = ['gui', '--image_path', path.join(proj, 'images'), '--import_path', sparseZero];
      const dbFile = path.join(proj, 'database.db');
      if (fs.existsSync(dbFile)) {
        guiArgs.push('--database_path', dbFile);
      }
      launchDetached(COLMAP_EXE, guiArgs, env, { bringFront: true, cwd: COLMAP_HOME });
      return sendJson(res, 200, { ok: true });
    }

    // Open Explorer Folder
    if (req.method === 'POST' && pathname === '/api/launch/explorer') {
      const body = await readJsonBody(req);
      const { scene, target = 'images' } = body;
      let folder = ROOT_DIR;
      if (target === 'tools') {
        folder = path.join(ROOT_DIR, 'tools');
        if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
      } else if (scene) {
        if (!isValidSceneName(scene)) return sendError(res, 400, '无效场景名');
        if (target === 'output') {
          folder = safeResolve(OUTPUT_DIR, scene);
          if (!fs.existsSync(folder)) fs.mkdirSync(folder, { recursive: true });
        } else {
          folder = safeResolve(DATA_DIR, scene, 'images');
        }
      }
      launchDetached('explorer.exe', [folder]);
      return sendJson(res, 200, { ok: true, folder });
    }

    // Shutdown Studio Server cleanly (only if idle or forced)
    if (req.method === 'POST' && pathname === '/api/server/shutdown') {
      sendJson(res, 200, { ok: true });
      stopActiveJob();
      setTimeout(() => process.exit(0), 200);
      return;
    }

    // Serve Static Frontend Assets
    if (req.method === 'GET') {
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = safeResolve(PUBLIC_DIR, relPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    sendError(res, 404, 'Not Found');
  } catch (err) {
    const code = err?.statusCode || 500;
    if (code >= 500) console.error('HTTP Error:', err);
    if (!res.headersSent) sendError(res, code, err.message || 'Internal Server Error');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`3DGS Studio server listening on http://127.0.0.1:${PORT}`);
});

function cleanup() {
  stopActiveJob();
  process.exit(0);
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
