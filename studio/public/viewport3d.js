// Custom zero-dependency WebGL2 renderer for:
// 1) 3D Gaussian Splats (EWA covariance projection + O(N) 16-bit counting depth sort)
// 2) Point-center mode
// 3) COLMAP sparse 3D point cloud + interactive camera frustums

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function mat4LookAt(eye, target, up) {
  const z = normalize3(sub3(eye, target)); // camera +Z points back toward eye
  let x = cross3(up, z);
  if (Math.hypot(x[0], x[1], x[2]) < 1e-5) {
    x = cross3([0, 0, 1], z);
  }
  x = normalize3(x);
  const y = cross3(z, x);

  // Column-major 4x4
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot3(x, eye), -dot3(y, eye), -dot3(z, eye), 1,
  ]);
}

function mat4Perspective(fovYRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovYRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error(`Shader error: ${log}`);
  }
  return s;
}

function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

// =====================================================================
// Shaders
// =====================================================================
const SPLAT_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 a_quad;
layout(location = 1) in int a_splatIdx;

uniform sampler2D u_texPos;
uniform sampler2D u_texCovA;
uniform sampler2D u_texCovB;
uniform sampler2D u_texColor;

uniform mat4 u_view;
uniform mat4 u_proj;
uniform vec2 u_viewport;
uniform vec2 u_focal;
uniform float u_splatScale;
uniform int u_texWidth;

out vec4 v_color;
out vec2 v_uv;

void main() {
  ivec2 tc = ivec2(a_splatIdx % u_texWidth, a_splatIdx / u_texWidth);
  vec3 pos = texelFetch(u_texPos, tc, 0).xyz;
  vec3 covA = texelFetch(u_texCovA, tc, 0).xyz;
  vec3 covB = texelFetch(u_texCovB, tc, 0).xyz;
  vec4 col = texelFetch(u_texColor, tc, 0);

  vec4 camPos = u_view * vec4(pos, 1.0);
  if (camPos.z > -0.05) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    v_color = vec4(0.0);
    v_uv = vec2(0.0);
    return;
  }

  vec4 clip = u_proj * camPos;
  vec2 ndc = clip.xy / clip.w;
  if (abs(ndc.x) > 1.5 || abs(ndc.y) > 1.5) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    v_color = vec4(0.0);
    v_uv = vec2(0.0);
    return;
  }

  float scale2 = u_splatScale * u_splatScale;
  mat3 Vrk = mat3(
    covA.x, covA.y, covA.z,
    covA.y, covB.x, covB.y,
    covA.z, covB.y, covB.z
  ) * scale2;

  float d = -camPos.z;
  float tx = camPos.x;
  float ty = camPos.y;
  float limX = 1.3 * (u_viewport.x * 0.5) / u_focal.x;
  float limY = 1.3 * (u_viewport.y * 0.5) / u_focal.y;
  tx = clamp(tx / d, -limX, limX) * d;
  ty = clamp(ty / d, -limY, limY) * d;

  // Jacobian of perspective projection (d = -camPos.z)
  mat3 J = mat3(
    u_focal.x / d, 0.0, 0.0,
    0.0, u_focal.y / d, 0.0,
    (u_focal.x * tx) / (d * d), (u_focal.y * ty) / (d * d), 0.0
  );

  mat3 W = mat3(u_view);
  mat3 T = J * W;
  mat3 cov2d = T * Vrk * transpose(T);

  float a = cov2d[0][0] + 0.3;
  float b = cov2d[0][1];
  float c = cov2d[1][1] + 0.3;

  float mid = 0.5 * (a + c);
  float det = a * c - b * b;
  float disc = sqrt(max(0.01, mid * mid - det));
  float lambda1 = max(0.1, mid + disc);
  float lambda2 = max(0.1, mid - disc);

  vec2 eigVec = vec2(b, lambda1 - a);
  float eigLen = length(eigVec);
  vec2 v1 = eigLen > 1e-6 ? eigVec / eigLen : vec2(1.0, 0.0);
  vec2 v2 = vec2(-v1.y, v1.x);

  float r1 = min(1024.0, 3.0 * sqrt(lambda1));
  float r2 = min(1024.0, 3.0 * sqrt(lambda2));
  vec2 offsetPx = a_quad.x * v1 * r1 + a_quad.y * v2 * r2;

  gl_Position = vec4(ndc + (offsetPx * 2.0) / u_viewport, clip.z / clip.w, 1.0);
  v_uv = a_quad * 3.0;
  v_color = col;
}
`;

const SPLAT_FS = `#version 300 es
precision highp float;

in vec4 v_color;
in vec2 v_uv;
out vec4 outColor;

void main() {
  float r2 = dot(v_uv, v_uv);
  if (r2 > 9.0) discard;
  float gauss = exp(-0.5 * r2);
  float alpha = min(0.99, v_color.a * gauss);
  if (alpha < 0.008) discard;
  outColor = vec4(v_color.rgb, alpha);
}
`;

const POINT_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_color;

uniform mat4 u_mvp;
uniform float u_pointSize;

out vec3 v_color;

void main() {
  gl_Position = u_mvp * vec4(a_pos, 1.0);
  gl_PointSize = u_pointSize;
  v_color = a_color;
}
`;

const POINT_FS = `#version 300 es
precision highp float;

in vec3 v_color;
out vec4 outColor;

void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  if (dot(d, d) > 0.25) discard;
  outColor = vec4(v_color, 1.0);
}
`;

const LINE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec4 a_color;

uniform mat4 u_mvp;
out vec4 v_color;

void main() {
  gl_Position = u_mvp * vec4(a_pos, 1.0);
  v_color = a_color;
}
`;

const LINE_FS = `#version 300 es
precision highp float;

in vec4 v_color;
out vec4 outColor;

void main() {
  outColor = v_color;
}
`;

export class StudioViewport3D {
  constructor(canvas, { onStats, onCameraSelect } = {}) {
    this.canvas = canvas;
    this.onStats = onStats || (() => {});
    this.onCameraSelect = onCameraSelect || (() => {});

    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true, // enables PNG snapshot export
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('浏览器未启用 WebGL2，无法初始化 3D 视口');
    this.gl = gl;

    // Programs & cached uniform locations (zero per-frame lookup overhead)
    this.splatProg = createProgram(gl, SPLAT_VS, SPLAT_FS);
    this.pointProg = createProgram(gl, POINT_VS, POINT_FS);
    this.lineProg = createProgram(gl, LINE_VS, LINE_FS);
    this.uSplat = {
      view: gl.getUniformLocation(this.splatProg, 'u_view'),
      proj: gl.getUniformLocation(this.splatProg, 'u_proj'),
      viewport: gl.getUniformLocation(this.splatProg, 'u_viewport'),
      focal: gl.getUniformLocation(this.splatProg, 'u_focal'),
      splatScale: gl.getUniformLocation(this.splatProg, 'u_splatScale'),
      texWidth: gl.getUniformLocation(this.splatProg, 'u_texWidth'),
      texPos: gl.getUniformLocation(this.splatProg, 'u_texPos'),
      texCovA: gl.getUniformLocation(this.splatProg, 'u_texCovA'),
      texCovB: gl.getUniformLocation(this.splatProg, 'u_texCovB'),
      texColor: gl.getUniformLocation(this.splatProg, 'u_texColor'),
    };
    this.uPoint = {
      mvp: gl.getUniformLocation(this.pointProg, 'u_mvp'),
      pointSize: gl.getUniformLocation(this.pointProg, 'u_pointSize'),
    };
    this.uLine = {
      mvp: gl.getUniformLocation(this.lineProg, 'u_mvp'),
    };

    // Quad geometry for instanced splats
    this.splatVao = gl.createVertexArray();
    gl.bindVertexArray(this.splatVao);
    this.quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.idxVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.idxVbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.INT, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);

    // Splat Data Textures
    this.texWidth = 2048;
    this.texPos = this._createDataTex();
    this.texCovA = this._createDataTex();
    this.texCovB = this._createDataTex();
    this.texColor = this._createDataTex();

    // Splat CPU arrays for sorting & point-mode
    this.splatCount = 0;
    this.totalPlySplats = 0;
    this.splatPositions = null;
    this.sortOrder = null;
    this.sortDepths = null;
    this.sortBuckets = new Int32Array(65536);
    this.sortStarts = new Int32Array(65536);

    // Point cloud buffer (used both for 'points' splat-center mode and 'sparse' COLMAP mode)
    this.splatCenterVao = gl.createVertexArray();
    this.splatCenterPosVbo = gl.createBuffer();
    this.splatCenterColVbo = gl.createBuffer();

    this.sparseVao = gl.createVertexArray();
    this.sparsePosVbo = gl.createBuffer();
    this.sparseColVbo = gl.createBuffer();
    this.sparsePointCount = 0;

    // Camera frustums lines
    this.frustumVao = gl.createVertexArray();
    this.frustumPosVbo = gl.createBuffer();
    this.frustumColVbo = gl.createBuffer();
    this.frustumVertCount = 0;
    this.frustums = [];
    this.selectedFrustumIdx = -1;

    // Render state
    this.mode = 'splat'; // 'splat' | 'points' | 'sparse'
    this.overlayCameras = true;
    this.splatScale = 1.0;
    this.pointSize = 3.0;
    this.bgColor = [0, 0, 0];
    this.turntable = false;

    // Orbit Camera state with smooth Apple inertial damping
    this.defaultFrame = {
      target: [0, 0, 0],
      up: [0, -1, 0],
      eye: [0, 0, -3],
      radius: 3,
    };
    this.camTarget = [0, 0, 0];
    this.camTargetGoal = [0, 0, 0];
    this.camUp = [0, -1, 0];
    this.camYaw = 0;
    this.camYawGoal = 0;
    this.camPitch = 0.2;
    this.camPitchGoal = 0.2;
    this.camDist = 3.0;
    this.camDistGoal = 3.0;
    this.customCameraPose = null; // when snapped directly to a COLMAP frustum

    this.lastSortForward = null;
    this.lastSortEye = null;
    this.lastViewMat = new Float32Array(16);
    this.lastProjMat = new Float32Array(16);

    // FPS tracking
    this.fpsFrames = 0;
    this.fpsLastTime = performance.now();
    this.currentFps = 0;
    this.running = true;

    this._initInput();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _createDataTex() {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  setMode(mode) {
    this.mode = mode;
  }

  setOverlayCameras(v) {
    this.overlayCameras = Boolean(v);
  }

  setSplatScale(v) {
    this.splatScale = Number(v) || 1.0;
  }

  setPointSize(v) {
    this.pointSize = Number(v) || 3.0;
  }

  setTurntable(v) {
    this.turntable = Boolean(v);
    if (v) this.customCameraPose = null;
  }

  setBgHex(hex) {
    const h = hex.replace('#', '');
    if (h.length === 6) {
      this.bgColor = [
        parseInt(h.slice(0, 2), 16) / 255,
        parseInt(h.slice(2, 4), 16) / 255,
        parseInt(h.slice(4, 6), 16) / 255,
      ];
    }
  }

  setDefaultCamera({ target, up, eye, radius }) {
    this.defaultFrame = {
      target: target || [0, 0, 0],
      up: normalize3(up || [0, -1, 0]),
      eye: eye || [0, 0, -3],
      radius: radius || 3,
    };
    this.resetCamera(false);
  }

  resetCamera(animate = true) {
    this.customCameraPose = null;
    const nextTarget = [...this.defaultFrame.target];
    this.camUp = normalize3(this.defaultFrame.up);
    const offset = sub3(this.defaultFrame.eye, nextTarget);
    const dist = Math.hypot(offset[0], offset[1], offset[2]);
    const nextDist = dist > 0.15 ? dist : Math.max(1.2, this.defaultFrame.radius * 1.45);

    const basis = this._getUpBasis();
    const dir = dist > 0.15 ? normalize3(offset) : basis.fwd;
    const horiz = Math.hypot(dot3(dir, basis.right), dot3(dir, basis.fwd));
    const nextPitch = Math.atan2(dot3(dir, this.camUp), Math.max(1e-5, horiz));
    const nextYaw = Math.atan2(dot3(dir, basis.right), dot3(dir, basis.fwd));

    this.camTargetGoal = nextTarget;
    this.camDistGoal = nextDist;
    this.camPitchGoal = nextPitch;
    this.camYawGoal = nextYaw;

    if (!animate) {
      this.camTarget = [...nextTarget];
      this.camDist = nextDist;
      this.camPitch = nextPitch;
      this.camYaw = nextYaw;
    }
    this.lastSortForward = null;
  }

  _getUpBasis() {
    const up = this.camUp;
    let ref = Math.abs(up[0]) < 0.85 ? [1, 0, 0] : [0, 0, 1];
    const right = normalize3(cross3(up, ref));
    const fwd = normalize3(cross3(right, up));
    return { up, right, fwd };
  }

  _computeEyeAndUp() {
    if (this.customCameraPose) {
      return this.customCameraPose;
    }
    const { up, right, fwd } = this._getUpBasis();
    const cp = Math.cos(this.camPitch);
    const sp = Math.sin(this.camPitch);
    const sy = Math.sin(this.camYaw);
    const cy = Math.cos(this.camYaw);

    const dir = add3(
      add3(scale3(right, cp * sy), scale3(fwd, cp * cy)),
      scale3(up, sp)
    );
    const eye = add3(this.camTarget, scale3(dir, this.camDist));
    return { eye, target: this.camTarget, up };
  }

  snapToFrustum(frustum) {
    const idx = this.frustums.findIndex((f) => f.id === frustum.id);
    this.selectedFrustumIdx = idx;
    this._rebuildFrustumColors();
    const pos = frustum.position;
    const fwd = frustum.forward;
    const up = frustum.up;
    this.customCameraPose = {
      eye: [...pos],
      target: add3(pos, scale3(fwd, Math.max(0.5, this.defaultFrame.radius * 0.8))),
      up: [...up],
    };
    this.lastSortForward = null;
  }

  clearSplats() {
    this.splatCount = 0;
    this.totalPlySplats = 0;
    this.splatPositions = null;
  }

  loadPackedSplats(arrayBuffer) {
    const gl = this.gl;
    const dv = new DataView(arrayBuffer);
    const magic = dv.getUint32(0, true);
    if (magic !== 0x544c5053) throw new Error('Invalid SPLT binary payload');

    const count = dv.getUint32(4, true);
    const totalVertices = dv.getUint32(8, true);
    const cx = dv.getFloat32(16, true);
    const cy = dv.getFloat32(20, true);
    const cz = dv.getFloat32(24, true);
    const radius = dv.getFloat32(28, true);

    const texW = this.texWidth;
    const texH = Math.max(1, Math.ceil(count / texW));
    const texPixels = texW * texH;

    const bufPos = new Float32Array(texPixels * 4);
    const bufCovA = new Float32Array(texPixels * 4);
    const bufCovB = new Float32Array(texPixels * 4);
    const bufColor = new Uint8Array(texPixels * 4);

    const positions = new Float32Array(count * 3);
    const pointCols = new Uint8Array(count * 3);

    for (let i = 0; i < count; i++) {
      const off = 32 + i * 40;
      const x = dv.getFloat32(off, true);
      const y = dv.getFloat32(off + 4, true);
      const z = dv.getFloat32(off + 8, true);
      const c00 = dv.getFloat32(off + 12, true);
      const c01 = dv.getFloat32(off + 16, true);
      const c02 = dv.getFloat32(off + 20, true);
      const c11 = dv.getFloat32(off + 24, true);
      const c12 = dv.getFloat32(off + 28, true);
      const c22 = dv.getFloat32(off + 32, true);
      const r = dv.getUint8(off + 36);
      const g = dv.getUint8(off + 37);
      const b = dv.getUint8(off + 38);
      const a = dv.getUint8(off + 39);

      const p4 = i * 4;
      bufPos[p4] = x; bufPos[p4 + 1] = y; bufPos[p4 + 2] = z; bufPos[p4 + 3] = 1;
      bufCovA[p4] = c00; bufCovA[p4 + 1] = c01; bufCovA[p4 + 2] = c02;
      bufCovB[p4] = c11; bufCovB[p4 + 1] = c12; bufCovB[p4 + 2] = c22;
      bufColor[p4] = r; bufColor[p4 + 1] = g; bufColor[p4 + 2] = b; bufColor[p4 + 3] = a;

      const p3 = i * 3;
      positions[p3] = x; positions[p3 + 1] = y; positions[p3 + 2] = z;
      pointCols[p3] = r; pointCols[p3 + 1] = g; pointCols[p3 + 2] = b;
    }

    gl.bindTexture(gl.TEXTURE_2D, this.texPos);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texW, texH, 0, gl.RGBA, gl.FLOAT, bufPos);

    gl.bindTexture(gl.TEXTURE_2D, this.texCovA);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texW, texH, 0, gl.RGBA, gl.FLOAT, bufCovA);

    gl.bindTexture(gl.TEXTURE_2D, this.texCovB);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, texW, texH, 0, gl.RGBA, gl.FLOAT, bufCovB);

    gl.bindTexture(gl.TEXTURE_2D, this.texColor);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, texW, texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, bufColor);

    // Point center VAO
    gl.bindVertexArray(this.splatCenterVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatCenterPosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatCenterColVbo);
    gl.bufferData(gl.ARRAY_BUFFER, pointCols, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.bindVertexArray(null);

    this.splatCount = count;
    this.totalPlySplats = totalVertices;
    this.splatPositions = positions;
    this.sortOrder = new Int32Array(count);
    this.sortDepths = new Float32Array(count);
    for (let i = 0; i < count; i++) this.sortOrder[i] = i;

    this.lastSortForward = null;

    return { count, totalVertices, center: [cx, cy, cz], radius };
  }

  loadSparseData(sparseData) {
    const gl = this.gl;
    if (!sparseData) {
      this.sparsePointCount = 0;
      this.frustums = [];
      this.frustumVertCount = 0;
      return;
    }

    const posArr = new Float32Array(sparseData.points.positions);
    const colArr = new Uint8Array(sparseData.points.colors);
    this.sparsePointCount = sparseData.points.sampled;

    gl.bindVertexArray(this.sparseVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sparsePosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.sparseColVbo);
    gl.bufferData(gl.ARRAY_BUFFER, colArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.bindVertexArray(null);

    this.frustums = sparseData.frustums || [];
    this.selectedFrustumIdx = -1;
    this._buildFrustumGeometry(sparseData.viewDefaults?.radius || 2.5);
  }

  _buildFrustumGeometry(sceneRadius) {
    const gl = this.gl;
    const fSize = Math.max(0.06, Math.min(0.45, sceneRadius * 0.055));
    // Each camera frustum has 8 line segments = 16 vertices
    const verts = new Float32Array(this.frustums.length * 16 * 3);
    let p = 0;

    for (const f of this.frustums) {
      const O = f.position;
      const hw = fSize * Math.min(1.6, f.aspect || 1.33) * 0.65;
      const hh = fSize * 0.65;
      const d = fSize;

      const center = add3(O, scale3(f.forward, d));
      const c0 = add3(center, add3(scale3(f.right, -hw), scale3(f.up, hh)));
      const c1 = add3(center, add3(scale3(f.right, hw), scale3(f.up, hh)));
      const c2 = add3(center, add3(scale3(f.right, hw), scale3(f.up, -hh)));
      const c3 = add3(center, add3(scale3(f.right, -hw), scale3(f.up, -hh)));

      const segs = [
        O, c0, O, c1, O, c2, O, c3,
        c0, c1, c1, c2, c2, c3, c3, c0,
      ];
      for (const v of segs) {
        verts[p++] = v[0];
        verts[p++] = v[1];
        verts[p++] = v[2];
      }
    }

    this.frustumVertCount = this.frustums.length * 16;

    gl.bindVertexArray(this.frustumVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.frustumPosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this._rebuildFrustumColors();
  }

  _rebuildFrustumColors() {
    const gl = this.gl;
    if (this.frustums.length === 0) return;
    const cols = new Float32Array(this.frustums.length * 16 * 4);
    let c = 0;
    for (let i = 0; i < this.frustums.length; i++) {
      const sel = i === this.selectedFrustumIdx;
      const rgba = sel ? [0.16, 0.59, 1.0, 1.0] : [0.32, 0.80, 0.62, 0.50];
      for (let v = 0; v < 16; v++) {
        cols[c++] = rgba[0];
        cols[c++] = rgba[1];
        cols[c++] = rgba[2];
        cols[c++] = rgba[3];
      }
    }
    gl.bindVertexArray(this.frustumVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.frustumColVbo);
    gl.bufferData(gl.ARRAY_BUFFER, cols, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  _sortSplatsIfNeeded(viewMat) {
    if (this.splatCount === 0 || !this.splatPositions) return;

    const fwd = [viewMat[2], viewMat[6], viewMat[10]];
    const tx = viewMat[12], ty = viewMat[13], tz = viewMat[14];
    if (this.lastSortForward) {
      const dFwd = dot3(fwd, this.lastSortForward);
      const dPos = Math.hypot(
        tx - this.lastSortEye[0],
        ty - this.lastSortEye[1],
        tz - this.lastSortEye[2]
      );
      if (dFwd > 0.9992 && dPos < 0.02) return;
    }

    this.lastSortForward = fwd;
    this.lastSortEye = [tx, ty, tz];

    const N = this.splatCount;
    const pos = this.splatPositions;
    const depths = this.sortDepths;
    const v2 = viewMat[2], v6 = viewMat[6], v10 = viewMat[10], v14 = viewMat[14];

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      const p3 = i * 3;
      const z = v2 * pos[p3] + v6 * pos[p3 + 1] + v10 * pos[p3 + 2] + v14;
      depths[i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const range = maxZ - minZ;
    if (range < 1e-6) return;
    const invRange = 65535 / range;

    const buckets = this.sortBuckets;
    const starts = this.sortStarts;
    buckets.fill(0);

    for (let i = 0; i < N; i++) {
      let b = ((depths[i] - minZ) * invRange) | 0;
      if (b < 0) b = 0;
      else if (b > 65535) b = 65535;
      buckets[b]++;
    }

    let acc = 0;
    for (let b = 0; b < 65536; b++) {
      starts[b] = acc;
      acc += buckets[b];
    }

    const order = this.sortOrder;
    for (let i = 0; i < N; i++) {
      let b = ((depths[i] - minZ) * invRange) | 0;
      if (b < 0) b = 0;
      else if (b > 65535) b = 65535;
      order[starts[b]++] = i;
    }

    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.idxVbo);
    gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
  }

  _initInput() {
    const c = this.canvas;
    let dragging = false;
    let button = 0;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let movedDist = 0;

    c.addEventListener('contextmenu', (e) => e.preventDefault());

    c.addEventListener('mousedown', (e) => {
      dragging = true;
      button = e.button;
      startX = lastX = e.clientX;
      startY = lastY = e.clientY;
      movedDist = 0;
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.hypot(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;

      if (this.customCameraPose && movedDist > 4) {
        // Exit snapped camera cleanly back into orbit around current target
        this.customCameraPose = null;
      }

      if (button === 0 && !e.shiftKey) {
        this.camYawGoal -= dx * 0.0055;
        this.camPitchGoal = Math.max(-1.48, Math.min(1.48, this.camPitchGoal + dy * 0.0055));
      } else {
        // Pan in camera right/up plane
        const { eye, target, up } = this._computeEyeAndUp();
        const fwd = normalize3(sub3(target, eye));
        const right = normalize3(cross3(fwd, up));
        const camUpOrtho = normalize3(cross3(right, fwd));
        const panScale = this.camDistGoal * 0.0014;
        const delta = add3(scale3(right, -dx * panScale), scale3(camUpOrtho, dy * panScale));
        this.camTargetGoal = add3(this.camTargetGoal, delta);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!dragging) return;
      dragging = false;
      if (movedDist < 5 && button === 0 && this.frustums.length > 0 && (this.overlayCameras || this.mode === 'sparse')) {
        this._pickFrustum(e.clientX, e.clientY);
      }
    });

    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.customCameraPose = null;
        const factor = Math.exp(e.deltaY * 0.0011);
        this.camDistGoal = Math.max(0.15, Math.min(80, this.camDistGoal * factor));
      },
      { passive: false }
    );
  }

  _pickFrustum(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const mvp = mat4Multiply(this.lastProjMat, this.lastViewMat);

    let bestIdx = -1;
    let bestD = 20; // 20px hit threshold
    for (let i = 0; i < this.frustums.length; i++) {
      const p = this.frustums[i].position;
      const w = mvp[3] * p[0] + mvp[7] * p[1] + mvp[11] * p[2] + mvp[15];
      if (w <= 0.05) continue;
      const ndcX = (mvp[0] * p[0] + mvp[4] * p[1] + mvp[8] * p[2] + mvp[12]) / w;
      const ndcY = (mvp[1] * p[0] + mvp[5] * p[1] + mvp[9] * p[2] + mvp[13]) / w;
      const sx = (ndcX * 0.5 + 0.5) * rect.width;
      const sy = (-ndcY * 0.5 + 0.5) * rect.height;
      const dist = Math.hypot(px - sx, py - sy);
      if (dist < bestD) {
        bestD = dist;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      this.selectedFrustumIdx = bestIdx;
      this._rebuildFrustumColors();
      this.onCameraSelect(this.frustums[bestIdx]);
    }
  }

  captureSnapshotDataUrl() {
    return this.canvas.toDataURL('image/png');
  }

  /**
   * Records a crisp 60fps 360-degree orbital showcase video (.webm) directly from the WebGL2 canvas.
   */
  recordTurntableVideo({ durationSec = 8, onProgress } = {}) {
    if (this._recorder && this._recorder.state === 'recording') {
      return Promise.reject(new Error('当前正在录制视频'));
    }
    if (typeof this.canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      return Promise.reject(new Error('当前浏览器不支持 Canvas 录屏 API'));
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    this.customCameraPose = null;
    const prevTurntable = this.turntable;
    this.turntable = false;
    const startYaw = this.camYaw;
    const startTs = performance.now();
    const durationMs = Math.max(2000, durationSec * 1000);

    const stream = this.canvas.captureStream(60);
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 8_000_000,
    });
    this._recorder = recorder;
    const chunks = [];

    return new Promise((resolve, reject) => {
      let rafId = 0;
      let stopped = false;

      const finish = () => {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(rafId);
        this.turntable = prevTurntable;
        if (recorder.state === 'recording') {
          recorder.stop();
        }
        stream.getTracks().forEach((t) => t.stop());
      };
      this._stopRecordingNow = finish;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = (e) => {
        finish();
        reject(e.error || new Error('视频录制失败'));
      };
      recorder.onstop = () => {
        this._recorder = null;
        this._stopRecordingNow = null;
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        resolve(blob);
      };

      const stepOrbit = (now) => {
        if (stopped) return;
        const elapsed = now - startTs;
        const t = Math.min(1, elapsed / durationMs);
        // Smooth Apple sinusoidal ease-in-out full 360-degree turn
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
        const yaw = startYaw + Math.PI * 2 * eased;
        this.camYaw = yaw;
        this.camYawGoal = yaw;
        if (onProgress) onProgress(elapsed / 1000, durationSec);
        if (t >= 1) {
          finish();
        } else {
          rafId = requestAnimationFrame(stepOrbit);
        }
      };

      recorder.start(120);
      rafId = requestAnimationFrame(stepOrbit);
    });
  }

  stopRecording() {
    if (this._stopRecordingNow) this._stopRecordingNow();
  }

  _loop() {
    if (!this.running) return;
    requestAnimationFrame(this._loop);

    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (w <= 2 || h <= 2) return;

    if (this.turntable && !this.customCameraPose) {
      this.camYawGoal += 0.0045;
    }

    // Silky Apple inertial orbit damping
    const damp = 0.16;
    this.camYaw += (this.camYawGoal - this.camYaw) * damp;
    this.camPitch += (this.camPitchGoal - this.camPitch) * damp;
    this.camDist += (this.camDistGoal - this.camDist) * damp;
    this.camTarget[0] += (this.camTargetGoal[0] - this.camTarget[0]) * damp;
    this.camTarget[1] += (this.camTargetGoal[1] - this.camTarget[1]) * damp;
    this.camTarget[2] += (this.camTargetGoal[2] - this.camTarget[2]) * damp;

    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    gl.clearColor(this.bgColor[0], this.bgColor[1], this.bgColor[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const { eye, target, up } = this._computeEyeAndUp();
    const fovY = (48 * Math.PI) / 180;
    const aspect = w / h;
    const viewMat = mat4LookAt(eye, target, up);
    const projMat = mat4Perspective(fovY, aspect, 0.03, 250.0);
    const mvp = mat4Multiply(projMat, viewMat);
    this.lastViewMat = viewMat;
    this.lastProjMat = projMat;

    const fy = (h * 0.5) / Math.tan(fovY / 2);
    const fx = fy;

    // 1) Draw COLMAP Sparse Points if in 'sparse' mode (or no splats loaded yet)
    if ((this.mode === 'sparse' || (this.splatCount === 0 && this.sparsePointCount > 0)) && this.sparsePointCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.useProgram(this.pointProg);
      gl.uniformMatrix4fv(this.uPoint.mvp, false, mvp);
      gl.uniform1f(this.uPoint.pointSize, this.pointSize * dpr * 1.3);
      gl.bindVertexArray(this.sparseVao);
      gl.drawArrays(gl.POINTS, 0, this.sparsePointCount);
    }

    // 2) Draw Camera Frustums if 'sparse' mode or overlay enabled
    if ((this.mode === 'sparse' || this.overlayCameras) && this.frustumVertCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.uLine.mvp, false, mvp);
      gl.bindVertexArray(this.frustumVao);
      gl.drawArrays(gl.LINES, 0, this.frustumVertCount);
    }

    // 3) Draw Gaussian Splats or Splat Point Centers
    if (this.mode === 'points' && this.splatCount > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.useProgram(this.pointProg);
      gl.uniformMatrix4fv(this.uPoint.mvp, false, mvp);
      gl.uniform1f(this.uPoint.pointSize, this.pointSize * dpr);
      gl.bindVertexArray(this.splatCenterVao);
      gl.drawArrays(gl.POINTS, 0, this.splatCount);
    } else if (this.mode === 'splat' && this.splatCount > 0) {
      this._sortSplatsIfNeeded(viewMat);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.useProgram(this.splatProg);
      gl.uniformMatrix4fv(this.uSplat.view, false, viewMat);
      gl.uniformMatrix4fv(this.uSplat.proj, false, projMat);
      gl.uniform2f(this.uSplat.viewport, w, h);
      gl.uniform2f(this.uSplat.focal, fx, fy);
      gl.uniform1f(this.uSplat.splatScale, this.splatScale);
      gl.uniform1i(this.uSplat.texWidth, this.texWidth);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texPos);
      gl.uniform1i(this.uSplat.texPos, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.texCovA);
      gl.uniform1i(this.uSplat.texCovA, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.texCovB);
      gl.uniform1i(this.uSplat.texCovB, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.texColor);
      gl.uniform1i(this.uSplat.texColor, 3);

      gl.bindVertexArray(this.splatVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.splatCount);
    }

    gl.bindVertexArray(null);

    // FPS counter
    this.fpsFrames++;
    const now = performance.now();
    if (now - this.fpsLastTime >= 400) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsLastTime));
      this.fpsFrames = 0;
      this.fpsLastTime = now;
      this.onStats({
        fps: this.currentFps,
        splatCount: this.splatCount,
        totalPlySplats: this.totalPlySplats,
        sparsePointCount: this.sparsePointCount,
        frustumCount: this.frustums.length,
        mode: this.mode,
      });
    }
  }

  destroy() {
    this.running = false;
  }
}
