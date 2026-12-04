import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const THUMB_ROOT = path.resolve(__dirname, '..', '.thumb_cache');
const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png']);
const inflightByScene = new Map();

function getThumbPath(sceneName, relPath) {
  const safeRel = relPath.replace(/[\\/]/g, '__');
  return path.join(THUMB_ROOT, sceneName, `${safeRel}.jpg`);
}

function isThumbFresh(srcPath, thumbPath) {
  if (!fs.existsSync(thumbPath)) return false;
  try {
    const sStat = fs.statSync(srcPath);
    const tStat = fs.statSync(thumbPath);
    return tStat.mtimeMs >= sStat.mtimeMs && tStat.size > 0;
  } catch {
    return false;
  }
}

export function invalidateSceneThumbs(sceneName) {
  const dir = path.join(THUMB_ROOT, sceneName);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function invalidateSingleThumb(sceneName, relPath) {
  const tp = getThumbPath(sceneName, relPath);
  if (fs.existsSync(tp)) {
    fs.unlinkSync(tp);
  }
}

/**
 * Generates missing or stale 320px thumbnails for a scene in one fast batched WIC PowerShell pass.
 * Multiple concurrent requests for the same scene coalesce onto a single background worker.
 */
export function ensureSceneThumbnails(sceneName, sceneDir) {
  if (inflightByScene.has(sceneName)) {
    return inflightByScene.get(sceneName);
  }

  const jobPromise = (async () => {
    const imgDir = path.join(sceneDir, 'images');
    const cacheDir = path.join(THUMB_ROOT, sceneName);
    if (!fs.existsSync(imgDir)) return;
    fs.mkdirSync(cacheDir, { recursive: true });

    const entries = fs.readdirSync(imgDir, { withFileTypes: true });
    const todo = [];
    for (const e of entries) {
      if (!e.isFile()) continue;
      if (!SUPPORTED_EXTS.has(path.extname(e.name).toLowerCase())) continue;
      const srcPath = path.join(imgDir, e.name);
      const thumbPath = getThumbPath(sceneName, e.name);
      if (!isThumbFresh(srcPath, thumbPath)) {
        todo.push({ src: srcPath, dst: thumbPath });
      }
    }

    if (todo.length === 0) return;

    const listPath = path.join(cacheDir, '_jobs.json');
    fs.writeFileSync(listPath, JSON.stringify(todo), 'utf8');

    const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName PresentationCore
$jobs = Get-Content -Raw -Encoding UTF8 '${listPath.replace(/'/g, "''")}' | ConvertFrom-Json
foreach ($j in $jobs) {
  try {
    $bi = New-Object System.Windows.Media.Imaging.BitmapImage
    $bi.BeginInit()
    $bi.UriSource = New-Object System.Uri($j.src)
    $bi.DecodePixelWidth = 320
    $bi.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
    $bi.EndInit()
    $bi.Freeze()

    $enc = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
    $enc.QualityLevel = 80
    $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bi))
    $tmp = $j.dst + '.tmp'
    $fs = [System.IO.File]::Open($tmp, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
    try { $enc.Save($fs) } finally { $fs.Dispose() }
    Move-Item -Force $tmp $j.dst
  } catch {}
}
`;

    await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { timeout: 120000 },
        () => {
          try {
            if (fs.existsSync(listPath)) fs.unlinkSync(listPath);
          } catch {}
          resolve();
        }
      );
    });
  })().finally(() => {
    inflightByScene.delete(sceneName);
  });

  inflightByScene.set(sceneName, jobPromise);
  return jobPromise;
}

export async function getOrBuildThumbnail(sceneName, sceneDir, relPath) {
  const srcPath = path.join(sceneDir, 'images', relPath);
  if (!fs.existsSync(srcPath)) return null;

  const thumbPath = getThumbPath(sceneName, relPath);
  if (isThumbFresh(srcPath, thumbPath)) {
    return thumbPath;
  }

  await ensureSceneThumbnails(sceneName, sceneDir);
  if (fs.existsSync(thumbPath)) return thumbPath;

  // Fallback to source if nested or WIC skipped unsupported image
  return srcPath;
}
