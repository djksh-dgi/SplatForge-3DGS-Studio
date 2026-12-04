import fs from 'node:fs';

const SH_C0 = 0.28209479177387814;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function sigmoid(x) {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/**
 * Reads only the ASCII PLY header (first 8 KB) in < 1 ms.
 */
export function inspectPlyHeader(filePath) {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  try {
    const probeSize = Math.min(8192, stat.size);
    const probe = Buffer.allocUnsafe(probeSize);
    fs.readSync(fd, probe, 0, probeSize, 0);

    let endIdx = probe.indexOf('end_header\n');
    let endLen = 11;
    if (endIdx === -1) {
      endIdx = probe.indexOf('end_header\r\n');
      endLen = 12;
    }
    if (endIdx === -1) {
      throw new Error('Invalid PLY: end_header not found');
    }

    const headerBytes = endIdx + endLen;
    const headerText = probe.subarray(0, headerBytes).toString('utf8');
    const lines = headerText.split(/\r?\n/);

    let format = 'unknown';
    let vertexCount = 0;
    let shDegree = null;
    let verticalAxis = null;
    const props = [];

    let inVertexElement = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('format ')) {
        format = line.slice(7).trim();
      } else if (line.startsWith('comment SH degree:')) {
        const d = parseInt(line.split(':')[1], 10);
        if (!Number.isNaN(d)) shDegree = d;
      } else if (line.startsWith('comment Vertical axis:')) {
        verticalAxis = line.split(':')[1].trim();
      } else if (line.startsWith('element ')) {
        const parts = line.split(/\s+/);
        if (parts[1] === 'vertex') {
          vertexCount = parseInt(parts[2], 10) || 0;
          inVertexElement = true;
        } else {
          inVertexElement = false;
        }
      } else if (inVertexElement && line.startsWith('property ')) {
        const parts = line.split(/\s+/);
        // Expected: property float <name>
        if (parts.length >= 3) {
          props.push({ type: parts[1], name: parts[2] });
        }
      }
    }

    const fRestCount = props.filter((p) => p.name.startsWith('f_rest_')).length;
    if (shDegree === null) {
      if (fRestCount === 0) shDegree = 0;
      else if (fRestCount === 9) shDegree = 1;
      else if (fRestCount === 24) shDegree = 2;
      else if (fRestCount === 45) shDegree = 3;
      else shDegree = 3;
    }

    const propOffsets = {};
    let byteOffset = 0;
    for (const p of props) {
      propOffsets[p.name] = byteOffset;
      byteOffset += (p.type === 'double' ? 8 : p.type === 'uchar' || p.type === 'uint8' ? 1 : 4);
    }

    return {
      filePath,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      format,
      headerBytes,
      vertexCount,
      strideBytes: byteOffset,
      shDegree,
      verticalAxis,
      propOffsets,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Packs a binary_little_endian 3DGS PLY into a compact WebGL2 buffer:
 * - 32-byte header:
 *     Uint32[0] magic ('SPLT' = 0x544C5053)
 *     Uint32[1] packedCount
 *     Uint32[2] totalVertices
 *     Uint32[3] shDegree
 *     Float32[4..6] centerX, centerY, centerZ
 *     Float32[7] radius
 * - packedCount * 40 bytes payload:
 *     Float32 x, y, z (12B)
 *     Float32 cov00, cov01, cov02 (12B)
 *     Float32 cov11, cov12, cov22 (12B)
 *     Uint8 r, g, b, a (4B)
 */
export function packPlyForWebGL(filePath, maxSplats = 350000) {
  const meta = inspectPlyHeader(filePath);
  if (!meta.format.startsWith('binary_little_endian')) {
    throw new Error(`Unsupported PLY format: ${meta.format}`);
  }

  const req = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  for (const key of req) {
    if (meta.propOffsets[key] === undefined) {
      throw new Error(`PLY missing required Gaussian property: ${key}`);
    }
  }

  const total = meta.vertexCount;
  const targetMax = Math.max(1000, Math.min(total, maxSplats || total));
  const raw = fs.readFileSync(filePath);
  const start = meta.headerBytes;
  const stride = meta.strideBytes;
  const o = meta.propOffsets;

  const maxOut = Math.min(total, targetMax);
  // O(N) 256-bin histogram importance sampling when PLY exceeds browser splat budget
  let selectedIndices = null;
  if (total > targetMax) {
    const scores = new Uint8Array(total);
    const hist = new Int32Array(256);
    for (let vIdx = 0; vIdx < total; vIdx++) {
      const base = start + vIdx * stride;
      if (base + stride > raw.length) break;
      const alpha = sigmoid(raw.readFloatLE(base + o.opacity));
      if (!Number.isFinite(alpha) || alpha < 0.015) {
        scores[vIdx] = 0;
        continue;
      }
      const meanLogScale =
        (raw.readFloatLE(base + o.scale_0) + raw.readFloatLE(base + o.scale_1) + raw.readFloatLE(base + o.scale_2)) / 3;
      const scaleWeight = clamp01((meanLogScale + 7.5) / 6.5);
      const imp = alpha * (0.3 + 0.7 * scaleWeight);
      const bin = Math.max(1, Math.min(255, Math.round(imp * 255)));
      scores[vIdx] = bin;
      hist[bin]++;
    }
    let acc = 0;
    let cutoffBin = 1;
    for (let b = 255; b >= 1; b--) {
      acc += hist[b];
      if (acc >= targetMax) {
        cutoffBin = b;
        break;
      }
    }
    selectedIndices = new Int32Array(maxOut);
    let ptr = 0;
    for (let vIdx = 0; vIdx < total && ptr < maxOut; vIdx++) {
      if (scores[vIdx] > cutoffBin) selectedIndices[ptr++] = vIdx;
    }
    if (ptr < maxOut) {
      const need = maxOut - ptr;
      const avail = hist[cutoffBin] || 1;
      const strideInBin = Math.max(1, avail / need);
      let seen = 0;
      let nextPick = 0;
      for (let vIdx = 0; vIdx < total && ptr < maxOut; vIdx++) {
        if (scores[vIdx] === cutoffBin) {
          if (seen >= nextPick) {
            selectedIndices[ptr++] = vIdx;
            nextPick += strideInBin;
          }
          seen++;
        }
      }
    }
    selectedIndices = selectedIndices.subarray(0, ptr);
  }

  // Allocate max possible output, slice to actual kept count (skip ultra-transparent splats)
  const iterCount = selectedIndices ? selectedIndices.length : total;
  const outBuf = Buffer.allocUnsafe(32 + iterCount * 40);
  const xs = [];
  const ys = [];
  const zs = [];

  let kept = 0;
  for (let i = 0; i < iterCount; i++) {
    const vIdx = selectedIndices ? selectedIndices[i] : i;
    const base = start + vIdx * stride;
    if (base + stride > raw.length) break;

    const rawOpac = raw.readFloatLE(base + o.opacity);
    const alpha = sigmoid(rawOpac);
    if (!Number.isFinite(alpha) || alpha < 0.01) continue;

    const x = raw.readFloatLE(base + o.x);
    const y = raw.readFloatLE(base + o.y);
    const z = raw.readFloatLE(base + o.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    const dc0 = raw.readFloatLE(base + o.f_dc_0);
    const dc1 = raw.readFloatLE(base + o.f_dc_1);
    const dc2 = raw.readFloatLE(base + o.f_dc_2);

    const sx = Math.min(8, Math.max(1e-6, Math.exp(raw.readFloatLE(base + o.scale_0))));
    const sy = Math.min(8, Math.max(1e-6, Math.exp(raw.readFloatLE(base + o.scale_1))));
    const sz = Math.min(8, Math.max(1e-6, Math.exp(raw.readFloatLE(base + o.scale_2))));

    let qw = raw.readFloatLE(base + o.rot_0);
    let qx = raw.readFloatLE(base + o.rot_1);
    let qy = raw.readFloatLE(base + o.rot_2);
    let qz = raw.readFloatLE(base + o.rot_3);
    const qLen = Math.hypot(qw, qx, qy, qz) || 1;
    qw /= qLen; qx /= qLen; qy /= qLen; qz /= qLen;

    // R * diag(sx, sy, sz)
    const r00 = (1 - 2 * (qy * qy + qz * qz)) * sx;
    const r01 = (2 * (qx * qy - qz * qw)) * sy;
    const r02 = (2 * (qx * qz + qy * qw)) * sz;

    const r10 = (2 * (qx * qy + qz * qw)) * sx;
    const r11 = (1 - 2 * (qx * qx + qz * qz)) * sy;
    const r12 = (2 * (qy * qz - qx * qw)) * sz;

    const r20 = (2 * (qx * qz - qy * qw)) * sx;
    const r21 = (2 * (qy * qz + qx * qw)) * sy;
    const r22 = (1 - 2 * (qx * qx + qy * qy)) * sz;

    // Sigma = M * M^T (symmetric 3x3)
    const c00 = r00 * r00 + r01 * r01 + r02 * r02;
    const c01 = r00 * r10 + r01 * r11 + r02 * r12;
    const c02 = r00 * r20 + r01 * r21 + r02 * r22;
    const c11 = r10 * r10 + r11 * r11 + r12 * r12;
    const c12 = r10 * r20 + r11 * r21 + r12 * r22;
    const c22 = r20 * r20 + r21 * r21 + r22 * r22;

    const outOff = 32 + kept * 40;
    outBuf.writeFloatLE(x, outOff);
    outBuf.writeFloatLE(y, outOff + 4);
    outBuf.writeFloatLE(z, outOff + 8);
    outBuf.writeFloatLE(c00, outOff + 12);
    outBuf.writeFloatLE(c01, outOff + 16);
    outBuf.writeFloatLE(c02, outOff + 20);
    outBuf.writeFloatLE(c11, outOff + 24);
    outBuf.writeFloatLE(c12, outOff + 28);
    outBuf.writeFloatLE(c22, outOff + 32);

    outBuf[outOff + 36] = Math.round(clamp01(0.5 + SH_C0 * dc0) * 255);
    outBuf[outOff + 37] = Math.round(clamp01(0.5 + SH_C0 * dc1) * 255);
    outBuf[outOff + 38] = Math.round(clamp01(0.5 + SH_C0 * dc2) * 255);
    outBuf[outOff + 39] = Math.round(clamp01(alpha) * 255);

    if ((kept & 7) === 0) {
      xs.push(x); ys.push(y); zs.push(z);
    }
    kept++;
  }

  let cx = 0, cy = 0, cz = 0, radius = 2.5;
  if (xs.length > 0) {
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);
    const med = Math.floor(xs.length * 0.5);
    const lo = Math.floor(xs.length * 0.12);
    const hi = Math.min(xs.length - 1, Math.floor(xs.length * 0.88));
    cx = xs[med];
    cy = ys[med];
    cz = zs[med];
    radius = Math.max(0.4, Math.hypot(xs[hi] - xs[lo], ys[hi] - ys[lo], zs[hi] - zs[lo]) * 0.55);
  }

  outBuf.writeUInt32LE(0x544c5053, 0); // 'SPLT'
  outBuf.writeUInt32LE(kept, 4);
  outBuf.writeUInt32LE(total, 8);
  outBuf.writeUInt32LE(meta.shDegree, 12);
  outBuf.writeFloatLE(cx, 16);
  outBuf.writeFloatLE(cy, 20);
  outBuf.writeFloatLE(cz, 24);
  outBuf.writeFloatLE(radius, 28);

  return outBuf.subarray(0, 32 + kept * 40);
}
