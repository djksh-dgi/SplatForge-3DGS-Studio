import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png']);

function parseExifOrientation(buf) {
  if (buf.length < 14) return null;
  if (buf.toString('ascii', 0, 6) !== 'Exif\0\0') return null;
  const tiff = 6;
  const le = buf[tiff] === 0x49 && buf[tiff + 1] === 0x49;
  const be = buf[tiff] === 0x4d && buf[tiff + 1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const ifdOff = tiff + u32(tiff + 4);
  if (ifdOff + 2 > buf.length) return null;
  const count = u16(ifdOff);
  for (let i = 0; i < count; i++) {
    const entry = ifdOff + 2 + i * 12;
    if (entry + 12 > buf.length) break;
    if (u16(entry) === 0x0112) {
      const val = u16(entry + 8);
      if (val >= 1 && val <= 8) return val;
    }
  }
  return null;
}

/**
 * Reads image width/height and JPEG EXIF orientation quickly without decoding pixels.
 */
export function readImageDimensions(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  let fd;
  try {
    const stat = fs.statSync(filePath);
    fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.allocUnsafe(Math.min(32, stat.size));
    if (fs.readSync(fd, hdr, 0, hdr.length, 0) < 24) return null;

    if (ext === '.png' && hdr[0] === 0x89 && hdr[1] === 0x50 && hdr[2] === 0x4e && hdr[3] === 0x47) {
      return {
        width: hdr.readUInt32BE(16),
        height: hdr.readUInt32BE(20),
        orientation: 1,
      };
    }

    if ((ext === '.jpg' || ext === '.jpeg') && hdr[0] === 0xff && hdr[1] === 0xd8) {
      let off = 2;
      const seg = Buffer.allocUnsafe(16);
      let steps = 0;
      let orientation = null;
      while (off + 4 < stat.size && steps < 256) {
        steps++;
        const n = fs.readSync(fd, seg, 0, Math.min(12, stat.size - off), off);
        if (n < 4) break;
        if (seg[0] !== 0xff) {
          off++;
          continue;
        }
        const marker = seg[1];
        if (marker === 0xff) {
          off++;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          off += 2;
          continue;
        }
        const segLen = seg.readUInt16BE(2);
        if (marker === 0xe1 && orientation === null && segLen >= 16) {
          const readLen = Math.min(segLen - 2, 16384);
          const app1 = Buffer.allocUnsafe(readLen);
          const got = fs.readSync(fd, app1, 0, readLen, off + 4);
          orientation = parseExifOrientation(app1.subarray(0, got));
        }
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (n >= 9) {
            return {
              height: seg.readUInt16BE(5),
              width: seg.readUInt16BE(7),
              orientation: orientation || 1,
            };
          }
          break;
        }
        if (segLen < 2) break;
        off += 2 + segLen;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function walkFiles(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      results.push({ full, rel, name: entry.name, isNested: dir !== baseDir });
    }
  }
  return results;
}

export function inspectScenePhotos(sceneDir) {
  const imgDir = path.join(sceneDir, 'images');
  const hasImagesDir = fs.existsSync(imgDir);
  const hasSparse = fs.existsSync(path.join(sceneDir, 'sparse', '0'));
  const hasDb = fs.existsSync(path.join(sceneDir, 'database.db'));
  const hasOrigBackup = fs.existsSync(path.join(sceneDir, 'images_orig'));

  const problems = [];
  const warnings = [];
  const notes = [];

  if (!hasImagesDir) {
    const loose = fs.existsSync(sceneDir)
      ? fs.readdirSync(sceneDir, { withFileTypes: true }).filter((d) => d.isFile() && SUPPORTED_EXTS.has(path.extname(d.name).toLowerCase()))
      : [];
    problems.push({
      code: 'NO_IMAGES_DIR',
      message: '缺少 images 子目录，请将照片直接放入 images/ 文件夹内。',
      fixable: false,
    });
    if (loose.length > 0) {
      problems.push({
        code: 'LOOSE_PHOTOS',
        message: `检测到场景根目录散落了 ${loose.length} 张照片，需要移入 images/ 文件夹。`,
        fixable: false,
      });
    }
    return {
      hasImagesDir,
      hasSparse,
      hasDb,
      hasOrigBackup,
      usableCount: 0,
      totalCount: 0,
      nestedCount: 0,
      badNameCount: 0,
      resolutions: [],
      byExt: {},
      images: [],
      problems,
      warnings,
      notes,
      status: 'error',
    };
  }

  const allFiles = walkFiles(imgDir);
  const directFiles = allFiles.filter((f) => !f.isNested);
  const nestedFiles = allFiles.filter((f) => f.isNested);

  const byExt = {};
  const badNames = [];
  const heicFiles = [];
  const unsupportedFiles = [];
  const resMap = new Map();
  const images = [];

  if (nestedFiles.length > 0) {
    warnings.push({
      code: 'NESTED_SUBFOLDERS',
      message: `有 ${nestedFiles.length} 个文件嵌套在子目录中（COLMAP 要求照片直接平铺在 images/ 下）。`,
      fixable: true,
      action: 'flatten',
    });
  }

  for (const f of directFiles) {
    const ext = path.extname(f.name).toLowerCase() || '(无扩展名)';
    byExt[ext] = (byExt[ext] || 0) + 1;
    const stat = fs.statSync(f.full);

    if (ext === '.heic') {
      heicFiles.push(f.name);
      continue;
    }
    if (!SUPPORTED_EXTS.has(ext)) {
      unsupportedFiles.push(f.name);
      continue;
    }

    const isBadName = /[^\x20-\x7E]/.test(f.name) || f.name.includes(' ');
    if (isBadName) badNames.push(f.name);

    const dims = readImageDimensions(f.full);
    const resKey = dims ? `${dims.width}x${dims.height}` : '未知';
    resMap.set(resKey, (resMap.get(resKey) || 0) + 1);

    images.push({
      name: f.name,
      rel: f.rel.replace(/\\/g, '/'),
      ext,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      width: dims?.width || null,
      height: dims?.height || null,
      orientation: dims?.orientation || 1,
      badName: isBadName,
    });
  }

  images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  // Check EXIF orientation consistency
  const orientCounts = new Map();
  let rotatedCount = 0;
  for (const im of images) {
    const o = im.orientation || 1;
    orientCounts.set(o, (orientCounts.get(o) || 0) + 1);
    if (o !== 1) rotatedCount++;
  }
  if (orientCounts.size > 1) {
    warnings.push({
      code: 'MIXED_EXIF_ORIENTATION',
      message: `检测到 ${orientCounts.size} 种不同的 EXIF 拍摄方向标签（含 ${rotatedCount} 张旋转帧），横竖屏混拍会显著降低 COLMAP 单相机标定精度。`,
      fixable: false,
    });
  } else if (rotatedCount > 0) {
    notes.push({
      code: 'EXIF_ROTATED_UNIFORM',
      message: `全部 ${rotatedCount} 张照片带有统一 EXIF 旋转标签（方向 ${images[0].orientation}），单相机内参一致但预览可能需要手动旋转视角。`,
    });
  }

  if (heicFiles.length > 0) {
    problems.push({
      code: 'HEIC_FILES',
      message: `发现 ${heicFiles.length} 张 iPhone HEIC 格式照片，COLMAP 无法直接读取，请先转为 JPG。`,
      fixable: false,
    });
  }
  if (unsupportedFiles.length > 0) {
    problems.push({
      code: 'UNSUPPORTED_EXT',
      message: `发现 ${unsupportedFiles.length} 个不支持的文件（如 ${unsupportedFiles.slice(0, 3).join(', ')}）。`,
      fixable: false,
    });
  }
  if (images.length === 0) {
    problems.push({
      code: 'NO_USABLE_PHOTOS',
      message: 'images/ 目录下没有可用的 jpg / jpeg / png 照片。',
      fixable: false,
    });
  } else if (images.length < 30) {
    warnings.push({
      code: 'LOW_COUNT',
      message: `当前仅 ${images.length} 张可用照片。30 张是最低门槛，建议 60–150 张且重叠度 ≥70%。`,
      fixable: false,
    });
  }

  if (badNames.length > 0) {
    warnings.push({
      code: 'BAD_FILENAMES',
      message: `有 ${badNames.length} 个文件名含中文或空格（如 ${badNames.slice(0, 3).join(', ')}），建议规范为纯英文命名。`,
      fixable: true,
      action: 'sanitizeNames',
    });
  }

  const knownRes = Array.from(resMap.entries()).filter(([k]) => k !== '未知');
  if (knownRes.length > 1) {
    warnings.push({
      code: 'MIXED_RESOLUTIONS',
      message: `检测到 ${knownRes.length} 种不同分辨率（${knownRes.map(([k, v]) => `${k}×${v}张`).join('、')}）。单相机标定建议保持横竖构图一致，勿中途切换镜头。`,
      fixable: false,
    });
  }

  // Warn if resolution is very high (>2400px long edge), since 15GB RAM + CPU SIFT runs much faster around 1600px
  let maxLongEdge = 0;
  for (const img of images) {
    if (img.width && img.height) {
      maxLongEdge = Math.max(maxLongEdge, img.width, img.height);
    }
  }
  if (maxLongEdge > 2600) {
    const ramGb = (os.totalmem() / 1024 ** 3).toFixed(1);
    notes.push({
      code: 'HIGH_RES_HINT',
      message: `照片最大长边达 ${maxLongEdge}px，本机 ${ramGb}GB 内存跑 COLMAP 时可考虑先缩放到 1600px/1920px（或保持原图、COLMAP 线程锁定 4）。`,
    });
  }

  let poseStale = false;
  if (hasSparse) {
    try {
      const sparseImgsBin = path.join(sceneDir, 'sparse', '0', 'images.bin');
      const sparseMtime = fs.existsSync(sparseImgsBin) ? fs.statSync(sparseImgsBin).mtimeMs : 0;
      const imgDirMtime = fs.statSync(imgDir).mtimeMs;
      const maxPhotoMtime = images.reduce((m, im) => Math.max(m, im.mtimeMs || 0), 0);
      // Allow 2s tolerance for filesystem timestamp jitter
      if (sparseMtime > 0 && (maxPhotoMtime > sparseMtime + 2000 || imgDirMtime > sparseMtime + 2000)) {
        poseStale = true;
      }
    } catch {
      poseStale = false;
    }
    if (poseStale) {
      warnings.push({
        code: 'STALE_SPARSE_POSE',
        message: '照片目录在 COLMAP 位姿生成后发生过增删或缩放，当前 sparse/0 位姿可能已过期，建议重新运行「一条龙」或「仅 COLMAP」。',
        fixable: false,
      });
    } else {
      notes.push({
        code: 'EXISTING_SPARSE',
        message: '该场景已存在 sparse/0 位姿；若只调整 Brush 训练参数，可直接跳过 COLMAP 阶段。',
      });
    }
  }

  const status = problems.length > 0 ? 'error' : warnings.length > 0 ? 'warn' : 'ok';

  return {
    hasImagesDir,
    hasSparse,
    poseStale,
    hasDb,
    hasOrigBackup,
    usableCount: images.length,
    totalCount: allFiles.length,
    nestedCount: nestedFiles.length,
    badNameCount: badNames.length,
    maxLongEdge,
    resolutions: Array.from(resMap.entries()).map(([resolution, count]) => ({ resolution, count })),
    byExt,
    images,
    problems,
    warnings,
    notes,
    status,
  };
}

export function flattenSubfolders(sceneDir) {
  const imgDir = path.join(sceneDir, 'images');
  if (!fs.existsSync(imgDir)) throw new Error('images folder does not exist');

  const allFiles = walkFiles(imgDir);
  const nested = allFiles.filter((f) => f.isNested);
  let moved = 0;

  for (const f of nested) {
    const ext = path.extname(f.name);
    const stem = path.basename(f.name, ext);
    let target = path.join(imgDir, f.name);
    let counter = 1;
    while (fs.existsSync(target)) {
      target = path.join(imgDir, `${stem}_${counter}${ext}`);
      counter++;
    }
    fs.renameSync(f.full, target);
    moved++;
  }

  // Clean up empty subdirectories
  const cleanEmptyDirs = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const sub = path.join(dir, entry.name);
        cleanEmptyDirs(sub);
        if (fs.readdirSync(sub).length === 0) fs.rmdirSync(sub);
      }
    }
  };
  cleanEmptyDirs(imgDir);

  return { moved };
}

export function sanitizeFilenames(sceneDir) {
  const imgDir = path.join(sceneDir, 'images');
  if (!fs.existsSync(imgDir)) throw new Error('images folder does not exist');

  const files = fs.readdirSync(imgDir, { withFileTypes: true }).filter((d) => d.isFile());
  let renamed = 0;
  let seq = 1;

  const used = new Set(files.map((f) => f.name.toLowerCase()));

  for (const f of files) {
    if (!/[^\x20-\x7E]/.test(f.name) && !f.name.includes(' ')) continue;
    const ext = path.extname(f.name).toLowerCase() || '.jpg';
    let candidate;
    do {
      candidate = `IMG_${String(seq).padStart(4, '0')}${ext}`;
      seq++;
    } while (used.has(candidate.toLowerCase()));

    used.add(candidate.toLowerCase());
    fs.renameSync(path.join(imgDir, f.name), path.join(imgDir, candidate));
    renamed++;
  }
  return { renamed };
}

export function downscaleSceneImages(sceneDir, maxEdge = 1600) {
  return new Promise((resolve, reject) => {
    const imgDir = path.join(sceneDir, 'images');
    const backupDir = path.join(sceneDir, 'images_orig');
    if (!fs.existsSync(imgDir)) return reject(new Error('images folder does not exist'));

    const edge = Math.max(480, Math.min(4096, Number(maxEdge) || 1600));
    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$imgDir = '${imgDir.replace(/'/g, "''")}'
$bakDir = '${backupDir.replace(/'/g, "''")}'
$maxEdge = ${edge}

if (-not (Test-Path $bakDir)) {
    New-Item -ItemType Directory -Force -Path $bakDir | Out-Null
    Copy-Item -Path (Join-Path $imgDir '*') -Destination $bakDir -Force
}

$files = Get-ChildItem $imgDir -File | Where-Object { $_.Extension -match '^\\.(jpg|jpeg|png)$' }
$resized = 0
foreach ($f in $files) {
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    $ms = New-Object System.IO.MemoryStream(,$bytes)
    $img = [System.Drawing.Image]::FromStream($ms)
    try {
        $long = [Math]::Max($img.Width, $img.Height)
        if ($long -le $maxEdge) { continue }
        $scale = $maxEdge / $long
        $w = [int][Math]::Round($img.Width * $scale)
        $h = [int][Math]::Round($img.Height * $scale)
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.DrawImage($img, 0, 0, $w, $h)
        } finally { $g.Dispose() }
        $fmt = if ($f.Extension.ToLower() -eq '.png') { [System.Drawing.Imaging.ImageFormat]::Png } else { [System.Drawing.Imaging.ImageFormat]::Jpeg }
        $tmp = $f.FullName + '.tmp'
        $bmp.Save($tmp, $fmt)
        $bmp.Dispose()
        $img.Dispose()
        $ms.Dispose()
        Move-Item -Force $tmp $f.FullName
        $resized++
        continue
    } finally {
        if ($img) { $img.Dispose() }
        if ($ms) { $ms.Dispose() }
    }
}
Write-Output ("RESIZED=" + $resized)
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { timeout: 180000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message));
        const m = String(stdout).match(/RESIZED=(\d+)/);
        resolve({ resized: m ? parseInt(m[1], 10) : 0, maxEdge: edge, backupCreated: fs.existsSync(backupDir) });
      }
    );
  });
}

export function restoreOriginalImages(sceneDir) {
  const imgDir = path.join(sceneDir, 'images');
  const backupDir = path.join(sceneDir, 'images_orig');
  if (!fs.existsSync(backupDir)) {
    throw new Error('No original backup (images_orig) found for this scene.');
  }
  const files = fs.readdirSync(backupDir, { withFileTypes: true }).filter((d) => d.isFile());
  let restored = 0;
  for (const f of files) {
    fs.copyFileSync(path.join(backupDir, f.name), path.join(imgDir, f.name));
    restored++;
  }
  return { restored };
}
