import fs from 'node:fs';
import path from 'node:path';

// COLMAP camera model parameter counts (from COLMAP src/colmap/sensor/models.h)
const CAMERA_MODEL_NAMES = {
  0: 'SIMPLE_PINHOLE',
  1: 'PINHOLE',
  2: 'SIMPLE_RADIAL',
  3: 'RADIAL',
  4: 'OPENCV',
  5: 'OPENCV_FISHEYE',
  6: 'FULL_OPENCV',
  7: 'FOV',
  8: 'SIMPLE_RADIAL_FISHEYE',
  9: 'RADIAL_FISHEYE',
  10: 'THIN_PRISM_FISHEYE',
};

const CAMERA_MODEL_PARAM_COUNTS = {
  0: 3,  // f, cx, cy
  1: 4,  // fx, fy, cx, cy
  2: 4,  // f, cx, cy, k
  3: 5,  // f, cx, cy, k1, k2
  4: 8,  // fx, fy, cx, cy, k1, k2, p1, p2
  5: 8,
  6: 12,
  7: 5,
  8: 4,
  9: 5,
  10: 12,
};

export function readCamerasBin(filePath) {
  const buf = fs.readFileSync(filePath);
  const numCameras = Number(buf.readBigUInt64LE(0));
  let off = 8;
  const cameras = new Map();

  for (let i = 0; i < numCameras; i++) {
    const id = buf.readUInt32LE(off); off += 4;
    const modelId = buf.readInt32LE(off); off += 4;
    const width = Number(buf.readBigUInt64LE(off)); off += 8;
    const height = Number(buf.readBigUInt64LE(off)); off += 8;
    const numParams = CAMERA_MODEL_PARAM_COUNTS[modelId] ?? 4;
    const params = [];
    for (let p = 0; p < numParams; p++) {
      params.push(buf.readDoubleLE(off));
      off += 8;
    }
    const fx = params[0] || Math.max(width, height);
    const fy = (modelId === 1 || modelId === 4 || modelId === 5 || modelId === 6 || modelId === 10)
      ? (params[1] || fx)
      : fx;
    cameras.set(id, {
      id,
      modelId,
      modelName: CAMERA_MODEL_NAMES[modelId] || `MODEL_${modelId}`,
      width,
      height,
      fx,
      fy,
      params,
    });
  }
  return cameras;
}

export function readImagesBin(filePath) {
  const buf = fs.readFileSync(filePath);
  const numImages = Number(buf.readBigUInt64LE(0));
  let off = 8;
  const images = [];

  for (let i = 0; i < numImages; i++) {
    const id = buf.readUInt32LE(off); off += 4;
    const qw = buf.readDoubleLE(off); off += 8;
    const qx = buf.readDoubleLE(off); off += 8;
    const qy = buf.readDoubleLE(off); off += 8;
    const qz = buf.readDoubleLE(off); off += 8;
    const tx = buf.readDoubleLE(off); off += 8;
    const ty = buf.readDoubleLE(off); off += 8;
    const tz = buf.readDoubleLE(off); off += 8;
    const cameraId = buf.readUInt32LE(off); off += 4;

    let end = off;
    while (end < buf.length && buf[end] !== 0) end++;
    const name = buf.toString('utf8', off, end);
    off = end + 1;

    const numPoints2D = Number(buf.readBigUInt64LE(off));
    off += 8 + numPoints2D * 24;

    // Rotation matrix R (world -> camera)
    const r00 = 1 - 2 * (qy * qy + qz * qz);
    const r01 = 2 * (qx * qy - qz * qw);
    const r02 = 2 * (qx * qz + qy * qw);
    const r10 = 2 * (qx * qy + qz * qw);
    const r11 = 1 - 2 * (qx * qx + qz * qz);
    const r12 = 2 * (qy * qz - qx * qw);
    const r20 = 2 * (qx * qz - qy * qw);
    const r21 = 2 * (qy * qz + qx * qw);
    const r22 = 1 - 2 * (qx * qx + qy * qy);

    // Camera center in world coordinates: C = -R^T * t
    const cx = -(r00 * tx + r10 * ty + r20 * tz);
    const cy = -(r01 * tx + r11 * ty + r21 * tz);
    const cz = -(r02 * tx + r12 * ty + r22 * tz);

    // Camera basis vectors in world coordinates (rows of R)
    // OpenCV camera convention: +X right, +Y down, +Z forward
    const right = [r00, r01, r02];
    const up = [-r10, -r11, -r12];
    const forward = [r20, r21, r22];

    images.push({
      id,
      name,
      cameraId,
      position: [cx, cy, cz],
      right,
      up,
      forward,
      numPoints2D,
    });
  }
  return images;
}

export function readPoints3DBin(filePath, maxReturnPoints = 60000) {
  const buf = fs.readFileSync(filePath);
  const numPoints = Number(buf.readBigUInt64LE(0));
  let off = 8;

  let totalError = 0;
  let totalObs = 0;

  const strideSample = numPoints > maxReturnPoints ? numPoints / maxReturnPoints : 1;
  const outCount = Math.min(numPoints, maxReturnPoints);
  const positions = new Array(outCount * 3);
  const colors = new Array(outCount * 3);
  const xs = [];
  const ys = [];
  const zs = [];

  let nextSampleAt = 0;
  let outIdx = 0;

  for (let i = 0; i < numPoints; i++) {
    off += 8; // point3D_id (uint64)
    const x = buf.readDoubleLE(off); off += 8;
    const y = buf.readDoubleLE(off); off += 8;
    const z = buf.readDoubleLE(off); off += 8;
    const r = buf[off];
    const g = buf[off + 1];
    const b = buf[off + 2];
    off += 3;
    const error = buf.readDoubleLE(off); off += 8;
    const trackLen = Number(buf.readBigUInt64LE(off));
    off += 8 + trackLen * 8;

    totalError += error;
    totalObs += trackLen;

    if (i >= nextSampleAt && outIdx < outCount) {
      positions[outIdx * 3] = x;
      positions[outIdx * 3 + 1] = y;
      positions[outIdx * 3 + 2] = z;
      colors[outIdx * 3] = r;
      colors[outIdx * 3 + 1] = g;
      colors[outIdx * 3 + 2] = b;
      xs.push(x);
      ys.push(y);
      zs.push(z);
      outIdx++;
      nextSampleAt += strideSample;
    }
  }

  // Robust centroid & radius via 10%-90% trimmed bounds
  let target = [0, 0, 0];
  let radius = 3.0;
  if (xs.length > 0) {
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);
    const lo = Math.floor(xs.length * 0.1);
    const hi = Math.min(xs.length - 1, Math.floor(xs.length * 0.9));
    const med = Math.floor(xs.length * 0.5);
    target = [xs[med], ys[med], zs[med]];
    const dx = xs[hi] - xs[lo];
    const dy = ys[hi] - ys[lo];
    const dz = zs[hi] - zs[lo];
    radius = Math.max(0.5, Math.hypot(dx, dy, dz) * 0.55);
  }

  return {
    totalPoints: numPoints,
    totalObservations: totalObs,
    meanTrackLength: numPoints > 0 ? totalObs / numPoints : 0,
    meanReprojectionError: numPoints > 0 ? totalError / numPoints : 0,
    sampledPoints: outIdx,
    positions: positions.slice(0, outIdx * 3),
    colors: colors.slice(0, outIdx * 3),
    target,
    radius,
  };
}

export function getSparseSummary(sparseZeroDir) {
  const camFile = path.join(sparseZeroDir, 'cameras.bin');
  const imgFile = path.join(sparseZeroDir, 'images.bin');
  const ptsFile = path.join(sparseZeroDir, 'points3D.bin');

  if (!fs.existsSync(camFile) || !fs.existsSync(imgFile) || !fs.existsSync(ptsFile)) {
    return null;
  }

  const camBuf = fs.readFileSync(camFile);
  const numCameras = Number(camBuf.readBigUInt64LE(0));
  const imgBuf = fs.readFileSync(imgFile);
  const numImages = Number(imgBuf.readBigUInt64LE(0));

  const ptsBuf = fs.readFileSync(ptsFile);
  const numPoints = Number(ptsBuf.readBigUInt64LE(0));
  let off = 8;
  let totalError = 0;
  let totalObs = 0;
  for (let i = 0; i < numPoints; i++) {
    off += 8 + 24 + 3;
    totalError += ptsBuf.readDoubleLE(off); off += 8;
    const trackLen = Number(ptsBuf.readBigUInt64LE(off));
    off += 8 + trackLen * 8;
    totalObs += trackLen;
  }

  return {
    cameras: numCameras,
    registeredImages: numImages,
    points3D: numPoints,
    observations: totalObs,
    meanTrackLength: numPoints > 0 ? totalObs / numPoints : 0,
    meanReprojectionError: numPoints > 0 ? totalError / numPoints : 0,
  };
}

export function parseColmapSparseFull(sparseZeroDir) {
  const camFile = path.join(sparseZeroDir, 'cameras.bin');
  const imgFile = path.join(sparseZeroDir, 'images.bin');
  const ptsFile = path.join(sparseZeroDir, 'points3D.bin');

  if (!fs.existsSync(camFile) || !fs.existsSync(imgFile) || !fs.existsSync(ptsFile)) {
    return null;
  }

  const camerasMap = readCamerasBin(camFile);
  const images = readImagesBin(imgFile);
  const pts = readPoints3DBin(ptsFile, 60000);

  // Camera-anchored initial view: prevents tilted upward shots or distant wall outliers
  // from skewing horizon roll or pulling the camera pivot 80m behind the subject.
  let avgUp = [0, -1, 0];
  let avgCamCenter = [0, 0, -2];
  let defaultTarget = pts.target;
  let defaultRadius = pts.radius;

  if (images.length > 0) {
    let cx = 0, cy = 0, cz = 0;
    let cMin = [Infinity, Infinity, Infinity];
    let cMax = [-Infinity, -Infinity, -Infinity];
    for (const im of images) {
      cx += im.position[0]; cy += im.position[1]; cz += im.position[2];
      for (let k = 0; k < 3; k++) {
        cMin[k] = Math.min(cMin[k], im.position[k]);
        cMax[k] = Math.max(cMax[k], im.position[k]);
      }
    }
    avgCamCenter = [cx / images.length, cy / images.length, cz / images.length];
    const camDiam = Math.max(1.0, Math.hypot(cMax[0] - cMin[0], cMax[1] - cMin[1], cMax[2] - cMin[2]));

    // Pick reference camera closest to the centroid of all camera positions
    let refCam = images[0];
    let bestCamD = Infinity;
    for (const im of images) {
      const d = Math.hypot(
        im.position[0] - avgCamCenter[0],
        im.position[1] - avgCamCenter[1],
        im.position[2] - avgCamCenter[2]
      );
      if (d < bestCamD) {
        bestCamD = d;
        refCam = im;
      }
    }

    avgUp = refCam.up;
    avgCamCenter = [...refCam.position];

    // Estimate near-subject distance from sparse points lying in front of refCam
    const frontDists = [];
    for (let i = 0; i < pts.sampledPoints; i++) {
      const dx = pts.positions[i * 3] - refCam.position[0];
      const dy = pts.positions[i * 3 + 1] - refCam.position[1];
      const dz = pts.positions[i * 3 + 2] - refCam.position[2];
      const depth = dx * refCam.forward[0] + dy * refCam.forward[1] + dz * refCam.forward[2];
      if (depth > 0.25) frontDists.push(depth);
    }
    let focusDist = Math.min(10, camDiam * 0.9);
    if (frontDists.length > 0) {
      frontDists.sort((a, b) => a - b);
      const p25 = frontDists[Math.floor(frontDists.length * 0.25)];
      focusDist = Math.max(1.2, Math.min(p25, Math.max(10, camDiam * 1.4)));
    }

    defaultTarget = [
      refCam.position[0] + refCam.forward[0] * focusDist,
      refCam.position[1] + refCam.forward[1] * focusDist,
      refCam.position[2] + refCam.forward[2] * focusDist,
    ];
    defaultRadius = focusDist;
  }

  const cameras = Array.from(camerasMap.values());
  const frustums = images.map((im) => {
    const cam = camerasMap.get(im.cameraId);
    const aspect = cam && cam.height > 0 ? cam.width / cam.height : 1.333;
    const fovY = cam && cam.fy > 0 ? 2 * Math.atan(cam.height / (2 * cam.fy)) : 0.9;
    return {
      id: im.id,
      name: im.name,
      position: im.position,
      right: im.right,
      up: im.up,
      forward: im.forward,
      aspect,
      fovY,
      numPoints2D: im.numPoints2D,
    };
  });

  return {
    summary: {
      cameras: cameras.length,
      registeredImages: images.length,
      points3D: pts.totalPoints,
      observations: pts.totalObservations,
      meanTrackLength: pts.meanTrackLength,
      meanReprojectionError: pts.meanReprojectionError,
    },
    cameras,
    frustums,
    points: {
      total: pts.totalPoints,
      sampled: pts.sampledPoints,
      positions: pts.positions,
      colors: pts.colors,
    },
    viewDefaults: {
      target: defaultTarget,
      radius: defaultRadius,
      avgUp,
      avgCamCenter,
    },
  };
}
