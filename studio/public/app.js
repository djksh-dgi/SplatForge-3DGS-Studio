import { StudioViewport3D } from '/viewport3d.js';

const state = {
  scenes: [],
  activeScene: null,
  activeTab: 'photos',
  photosData: null,
  photoFilter: 'all',
  outputsData: [],
  sparseCache: new Map(),
  runMode: 'full',
  job: { status: 'idle', logs: [] },
  userEditedRunTag: false,
  logExpanded: false,
  viewport: null,
  viewportLoadedKey: null,
  selectedCameraFrustum: null,
  reportData: null,
  lightboxItems: [],
  lightboxIndex: -1,
  selectedPhotos: new Set(),
  queue: { active: false, items: [] },
  hiddenMultiRuns: new Set(),
  isRecordingVideo: false,
  rootDir: '.',
};

const $ = (id) => document.getElementById(id);

// =====================================================================
// Utilities & Formatting
// =====================================================================
function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** idx).toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '--';
  return Number(n).toLocaleString('en-US');
}

function fmtDuration(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--';
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const ICON_SVG = {
  ok: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex-shrink:0;color:var(--ok)"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 8.2L7.1 9.9L10.7 6.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  warn: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex-shrink:0;color:var(--warn)"><path d="M8 2.4L14 13H2L8 2.4Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.4V9.4M8 11.2V11.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  error: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex-shrink:0;color:var(--err)"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M5.8 5.8L10.2 10.2M10.2 5.8L5.8 10.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  note: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" style="flex-shrink:0;color:var(--ink-subtle)"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.2V11M8 5.1V5.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  close: `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  emptyCube: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2L13.5 5V11L8 14L2.5 11V5L8 2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
};

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${type === 'err' ? ICON_SVG.error : ICON_SVG.ok}<span>${escapeHtml(msg)}</span>`;
  $('toastContainer').appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 230);
  }, 3200);
}

// Apple Liquid-Glass Sliding Segmented Glider
function syncGlider(container) {
  if (!container) return;
  const glider = container.querySelector(':scope > .seg-glider');
  const active = container.querySelector(':scope > .active');
  if (!glider || !active) return;
  const w = active.offsetWidth;
  if (w <= 0) return;
  glider.style.width = `${w}px`;
  glider.style.transform = `translateX(${active.offsetLeft}px)`;
  glider.style.opacity = '1';
}

function syncAllGliders() {
  syncGlider($('mainNavTabs'));
  syncGlider($('runModeSwitch'));
  syncGlider($('vpModeSwitch'));
  syncGlider($('galleryFilterSwitch'));
  syncGlider($('reportModeSwitch'));
}

function getThemeMode() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, silent = false) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('splatforge_theme', next);
  } catch {
    // ignore storage errors
  }
  // Re-render charts so SVG axes & stroke palette match light/dark contrast
  if (state.activeTab === 'pipeline' || state.outputsData?.length > 0) {
    renderTelemetryAndCheckpoints();
  }
  if (state.activeTab === 'report' || state.outputsData?.length > 0) {
    renderMultiRunChart();
  }
  if (!silent) {
    toast(next === 'dark' ? '已切换至 Apple 暗夜 Pro 外观' : '已切换至 Apple 浅色画廊外观');
  }
}

let pendingConfirmResolve = null;

function appleConfirm({ title = '请确认操作', message = '', eyebrow = 'Confirm Action', okText = '确认', danger = false } = {}) {
  return new Promise((resolve) => {
    pendingConfirmResolve = resolve;
    $('confirmModalEyebrow').textContent = eyebrow;
    $('confirmModalTitle').textContent = title;
    $('confirmModalMessage').textContent = message;
    const okBtn = $('btnConfirmOk');
    okBtn.textContent = okText;
    okBtn.className = danger ? 'danger-btn' : 'inverse-btn';
    openModal('modalConfirm');
  });
}

function settleConfirm(result) {
  const fn = pendingConfirmResolve;
  pendingConfirmResolve = null;
  closeModal('modalConfirm');
  if (fn) fn(result);
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) errText = data.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// =====================================================================
// Navigation & Modals
// =====================================================================
function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  syncGlider($('mainNavTabs'));

  document.querySelectorAll('.main-stage > .view-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabId}`);
  });

  if (!state.activeScene) {
    $('emptyStateView').classList.remove('hidden');
    $('emptyStateView').classList.add('active');
    document.querySelectorAll('.main-stage > .view-panel:not(#emptyStateView)').forEach((p) => p.classList.remove('active'));
    return;
  }
  $('emptyStateView').classList.add('hidden');
  $('emptyStateView').classList.remove('active');

  if (tabId === 'viewport') {
    ensureViewportInit();
    refreshViewportForScene();
  } else if (tabId === 'report') {
    refreshReportTab();
  } else if (tabId === 'pipeline') {
    renderTelemetryAndCheckpoints();
  }
  syncTopbarScrollState();
  requestAnimationFrame(syncAllGliders);
}

function openLightboxAt(idx) {
  const list = state.lightboxItems || [];
  if (list.length === 0) return;
  const clamped = Math.max(0, Math.min(list.length - 1, idx));
  state.lightboxIndex = clamped;
  const item = list[clamped];

  $('lightboxTitle').textContent = item.name;
  if ($('lightboxCounter')) $('lightboxCounter').textContent = `${clamped + 1} / ${list.length}`;
  if ($('btnLightboxPrev')) $('btnLightboxPrev').disabled = clamped <= 0;
  if ($('btnLightboxNext')) $('btnLightboxNext').disabled = clamped >= list.length - 1;

  const img = $('lightboxImg');
  img.classList.add('is-loading');
  img.onload = () => img.classList.remove('is-loading');
  img.onerror = () => img.classList.remove('is-loading');
  img.src = item.src;

  if ($('modalLightbox').classList.contains('hidden')) {
    openModal('modalLightbox');
  }
}

function pulseViewportReticle() {
  const el = $('vpReticle');
  if (!el) return;
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
}

let lastModalOpener = null;

function openModal(id) {
  lastModalOpener = document.activeElement;
  const el = $(id);
  el.classList.remove('closing');
  el.classList.remove('hidden');
  const firstFocus = el.querySelector('input, button:not([data-close-modal])');
  if (firstFocus) setTimeout(() => firstFocus.focus(), 40);
}

function closeModal(id) {
  const el = $(id);
  if (!el || el.classList.contains('hidden') || el.classList.contains('closing')) return;
  el.classList.add('closing');
  setTimeout(() => {
    el.classList.add('hidden');
    el.classList.remove('closing');
  }, 190);
  if (lastModalOpener && typeof lastModalOpener.focus === 'function') {
    lastModalOpener.focus();
    lastModalOpener = null;
  }
}

// =====================================================================
// System Health & SSE
// =====================================================================
let setupBannerDismissed = false;

async function pollHealth() {
  try {
    const h = await api('/api/health');
    if (h.rootDir) state.rootDir = h.rootDir;
    const ramUsedGb = ((h.ramTotalBytes - h.ramFreeBytes) / 1024 ** 3).toFixed(1);
    const ramTotalGb = (h.ramTotalBytes / 1024 ** 3).toFixed(1);
    const diskFreeGb = (h.diskFreeBytes / 1024 ** 3).toFixed(0);
    const gpuShort = h.gpuShort || 'Vulkan GPU';
    $('hwGpuLabel').textContent = `${gpuShort} · Vulkan`;
    $('hwRamLabel').textContent = `RAM ${ramUsedGb}/${ramTotalGb}G`;
    $('hwPill').title = `GPU: ${h.gpu || 'Vulkan GPU'} | CPU: ${h.cpu || 'CPU'} | 内存: ${ramUsedGb}/${ramTotalGb} GB | 可用磁盘 ${diskFreeGb} GB`;
    if ($('specGpuName')) $('specGpuName').textContent = `${gpuShort} · Vulkan`;
    if ($('specCpuThreads') && h.cpuThreads) $('specCpuThreads').textContent = `${h.cpuThreads} 线程`;
    if ($('specRamGuard')) $('specRamGuard').textContent = `${ramTotalGb}GB · ≤4T`;

    const missing = [];
    if (h.colmapAvailable === false) missing.push('COLMAP (tools/colmap/bin/colmap.exe)');
    if (h.brushAvailable === false) missing.push('Brush (tools/brush/brush_app.exe)');
    const banner = $('setupBanner');
    if (banner && !setupBannerDismissed) {
      if (missing.length > 0) {
        $('setupBannerText').textContent = `尚未检测到外部引擎：${missing.join('、')}。下载解压放入 tools/ 后即可开始重建（详见 README.md）。`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }
  } catch {
    $('hwRamLabel').textContent = '服务连接中...';
  }
}

function connectSSE() {
  const es = new EventSource('/api/events');

  es.addEventListener('job:state', (e) => {
    const data = JSON.parse(e.data);
    const prevLogs = state.job.logs || [];
    state.job = { ...data, logs: data.logs || prevLogs };
    updateJobUI();
  });

  es.addEventListener('job:log', (e) => {
    const line = JSON.parse(e.data);
    if (!state.job.logs) state.job.logs = [];
    state.job.logs.push(line);
    if (state.job.logs.length > 1500) state.job.logs.shift();
    appendLogLine(line);
  });

  es.addEventListener('job:completed', async (e) => {
    const info = JSON.parse(e.data);
    toast(`场景 "${info.scene}" 任务已完成！`, 'ok');
    state.sparseCache.delete(info.scene);
    await loadScenes(info.scene);
    if (state.activeScene === info.scene) {
      await loadSceneDetails(info.scene);
    }
  });

  es.addEventListener('queue:state', (e) => {
    state.queue = JSON.parse(e.data);
    renderQueueBanner();
  });

  es.addEventListener('queue:completed', async (e) => {
    const info = JSON.parse(e.data);
    toast(`消融队列「${info.suiteName}」已完成（${info.completedCount}/${info.total}）`, 'ok');
    await loadScenes(info.scene);
    if (state.activeScene === info.scene) {
      await loadSceneDetails(info.scene);
    }
  });

  es.onerror = () => {
    es.close();
    setTimeout(connectSSE, 2000);
  };
}

// =====================================================================
// Scenes List & Selection
// =====================================================================
async function loadScenes(preferScene = null) {
  const data = await api('/api/scenes');
  state.scenes = data.scenes || [];
  if ($('sidebarSceneCount')) $('sidebarSceneCount').textContent = String(state.scenes.length);

  const q = $('sceneSearchInput').value.trim().toLowerCase();
  const filtered = q ? state.scenes.filter((s) => s.name.toLowerCase().includes(q)) : state.scenes;

  renderSceneList(filtered);

  if (preferScene && state.scenes.some((s) => s.name === preferScene)) {
    await selectScene(preferScene);
  } else if (!state.activeScene && state.scenes.length > 0) {
    await selectScene(state.scenes[0].name);
  } else if (state.scenes.length === 0) {
    state.activeScene = null;
    $('activeSceneBadge').textContent = '暂无场景';
    switchTab(state.activeTab);
  } else if (state.activeScene) {
    // Update active badge highlight
    renderSceneList(filtered);
  }
}

function renderSceneList(scenes) {
  const container = $('sceneList');
  if (scenes.length === 0) {
    container.innerHTML = `<div class="muted" style="padding:18px;text-align:center">暂无匹配场景</div>`;
    return;
  }

  container.innerHTML = scenes
    .map((s) => {
      const isActive = s.name === state.activeScene;
      let dotClass = 'idle';
      let poseLabel = '未求位姿';
      if (s.hasSparse && s.sparseSummary) {
        const pct = s.photoCount > 0 ? Math.round((s.sparseSummary.registeredImages / s.photoCount) * 100) : 100;
        dotClass = pct >= 85 ? 'ok' : 'warn';
        poseLabel = `位姿 ${pct}%`;
      }
      const thumbHtml = s.coverImage
        ? `<img class="scene-thumb" src="${s.coverImage}" loading="lazy" decoding="async" alt="" />`
        : `<div class="scene-thumb-empty">${ICON_SVG.emptyCube}</div>`;
      const psnrBadge = s.peakPsnr ? `<span class="scene-psnr">${s.peakPsnr.toFixed(1)}dB</span>` : '';

      return `
        <button class="scene-card ${isActive ? 'active' : ''}" data-scene="${escapeHtml(s.name)}">
          ${thumbHtml}
          <div class="scene-meta">
            <div class="scene-name-row">
              <span class="scene-name">${escapeHtml(s.name)}</span>
              ${psnrBadge}
            </div>
            <div class="scene-stats-row">
              <span class="status-dot ${dotClass}"></span>
              <span>${s.photoCount} 图</span>
              <span>·</span>
              <span>${poseLabel}</span>
              ${s.plyCount > 0 ? `<span>· ${s.plyCount} PLY</span>` : ''}
            </div>
          </div>
        </button>
      `;
    })
    .join('');

  container.querySelectorAll('.scene-card').forEach((card) => {
    card.addEventListener('click', () => selectScene(card.dataset.scene));
  });
}

async function selectScene(name) {
  state.activeScene = name;
  state.viewportLoadedKey = null;
  state.selectedCameraFrustum = null;
  state.selectedPhotos.clear();
  state.hiddenMultiRuns.clear();
  $('vpCameraCard').classList.add('hidden');
  $('activeSceneBadge').textContent = name;
  document.querySelectorAll('.scene-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.scene === name);
  });
  switchTab(state.activeTab);
  await loadSceneDetails(name);
}

async function loadSceneDetails(name) {
  try {
    const [photosData, outputsRes] = await Promise.all([
      api(`/api/scenes/${encodeURIComponent(name)}/photos`),
      api(`/api/scenes/${encodeURIComponent(name)}/outputs`),
    ]);
    if (state.activeScene !== name) return;
    state.photosData = photosData;
    state.outputsData = outputsRes.runs || [];

    renderPhotosTab();
    renderTelemetryAndCheckpoints();
    if (state.activeTab === 'viewport') {
      await refreshViewportForScene();
    } else if (state.activeTab === 'report') {
      await refreshReportTab();
    }
  } catch (err) {
    toast(`加载场景失败: ${err.message}`, 'err');
  }
}

// =====================================================================
// TAB 01: Photos & Preflight
// =====================================================================
function renderPhotosTab() {
  const name = state.activeScene;
  const p = state.photosData;
  if (!name || !p) return;

  const sceneSummary = state.scenes.find((s) => s.name === name);
  $('photosSceneTitle').textContent = `${name} · 照片与体检`;
  $('photosScenePath').textContent = `${state.rootDir}\\data\\${name}\\images`;
  if ($('sceneDiskBadge')) {
    $('sceneDiskBadge').textContent = sceneSummary?.diskBytes ? fmtBytes(sceneSummary.diskBytes) : '--';
  }

  // KPIs with Apple Keynote smooth count-up & refresh pulse
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const setKpi = (id, text) => {
    const el = $(id);
    if (el.textContent !== text) {
      el.textContent = text;
      el.classList.remove('kpi-pulse');
      void el.offsetWidth;
      el.classList.add('kpi-pulse');
    }
  };
  const animateCount = (id, target, suffix) => {
    const el = $(id);
    const finalText = `${target}${suffix}`;
    if (reducedMotion || el.textContent === finalText) {
      el.textContent = finalText;
      return;
    }
    const startVal = parseInt(el.textContent, 10);
    const from = Number.isFinite(startVal) ? startVal : 0;
    const t0 = performance.now();
    const dur = 380;
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = Math.round(from + (target - from) * eased);
      el.textContent = `${cur}${suffix}`;
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = finalText;
    };
    requestAnimationFrame(tick);
  };
  animateCount('kpiPhotoCount', p.usableCount, ' 张');
  $('kpiPhotoHint').textContent =
    p.usableCount < 30 ? '低于 30 张门槛，建议补拍' : p.usableCount < 60 ? '可用（60–150 张效果更佳）' : '照片数量充足';

  if (p.resolutions.length === 1) {
    setKpi('kpiResolution', p.resolutions[0].resolution);
    $('kpiResolutionHint').textContent = `全部一致 (${p.resolutions[0].count} 张)`;
  } else if (p.resolutions.length > 1) {
    setKpi('kpiResolution', `${p.resolutions.length} 种混用`);
    $('kpiResolutionHint').textContent = p.resolutions.map((r) => `${r.resolution}(${r.count})`).join(' · ');
  } else {
    setKpi('kpiResolution', '--');
    $('kpiResolutionHint').textContent = '暂无可用照片';
  }

  const poseMeter = $('kpiPoseMeterFill');
  if (sceneSummary?.hasSparse && sceneSummary.sparseSummary) {
    const sp = sceneSummary.sparseSummary;
    const pctNum = p.usableCount > 0 ? Math.min(100, Math.round((sp.registeredImages / p.usableCount) * 100)) : 100;
    setKpi('kpiPoseStatus', `${sp.registeredImages}/${p.usableCount} (${pctNum}%)`);
    $('kpiPoseHint').textContent = `${fmtNum(sp.points3D)} 点 · 误差 ${sp.meanReprojectionError.toFixed(2)} px`;
    if (poseMeter) {
      poseMeter.style.width = `${pctNum}%`;
      poseMeter.className = `kpi-meter-fill ${pctNum >= 85 ? 'ok' : 'warn'}`;
    }
  } else {
    setKpi('kpiPoseStatus', '未求位姿');
    $('kpiPoseHint').textContent = '需运行 COLMAP SfM';
    if (poseMeter) {
      poseMeter.style.width = '0%';
      poseMeter.className = 'kpi-meter-fill';
    }
  }

  const totalPlys = state.outputsData.reduce((acc, r) => acc + r.checkpoints.length, 0);
  let peakPsnr = null;
  for (const r of state.outputsData) {
    if (r.bestEval && (peakPsnr === null || r.bestEval.psnr > peakPsnr)) peakPsnr = r.bestEval.psnr;
  }
  animateCount('kpiOutputCount', totalPlys, ' PLY');
  $('kpiPeakPsnrHint').textContent = peakPsnr ? `历史最高 PSNR: ${peakPsnr.toFixed(2)} dB` : `${state.outputsData.length} 个运行批次`;

  // Preflight Badge & List
  const badge = $('preflightStatusBadge');
  badge.className = 'badge';
  if (p.status === 'error') {
    badge.classList.add('badge-err');
    badge.textContent = `${p.problems.length} 项阻塞问题`;
  } else if (p.status === 'warn') {
    badge.classList.add('badge-warn');
    badge.textContent = `${p.warnings.length} 项警告`;
  } else {
    badge.classList.add('badge-ok');
    badge.textContent = '体检通过 · 可直接重建';
  }

  $('btnRestoreOriginals').classList.toggle('hidden', !p.hasOrigBackup);

  const items = [];
  for (const pr of p.problems) items.push({ cls: 'error', ...pr });
  for (const w of p.warnings) items.push({ cls: 'warn', ...w });
  for (const n of p.notes) items.push({ cls: 'note', ...n });
  if (p.problems.length === 0 && p.warnings.length === 0) {
    items.unshift({
      cls: 'ok',
      message: `所有 ${p.usableCount} 张照片路径、格式、命名均规范，可以直接启动 COLMAP + Brush 重建。`,
      fixable: false,
    });
  }

  $('preflightList').innerHTML = items
    .map((it, idx) => {
      let btn = '';
      if (it.fixable && it.action === 'flatten') {
        btn = `<button class="accent-btn-sm" data-fix="flatten">一键扁平化移入 images/</button>`;
      } else if (it.fixable && it.action === 'sanitizeNames') {
        btn = `<button class="accent-btn-sm" data-fix="sanitizeNames">一键规范英文命名</button>`;
      }
      const ic = ICON_SVG[it.cls] || ICON_SVG.note;
      return `<div class="preflight-item ${it.cls}" style="--i:${idx}"><div class="preflight-item-lead">${ic}<span>${escapeHtml(it.message)}</span></div>${btn}</div>`;
    })
    .join('');

  $('preflightList').querySelectorAll('[data-fix]').forEach((btn) => {
    btn.addEventListener('click', () => runPhotoFix(btn.dataset.fix));
  });

  renderPhotoGallery();
}

function syncBatchSelectionUI() {
  const n = state.selectedPhotos.size;
  $('batchSelectionBar').classList.toggle('hidden', n === 0);
  $('batchSelectedCount').textContent = `已选 ${n} 张`;
}

function renderPhotoGallery() {
  const p = state.photosData;
  const name = state.activeScene;
  if (!p || !name) return;

  // Determine dominant resolution to flag resolution outliers cleanly
  const domRes = p.resolutions[0]?.resolution || null;
  const issueNames = (p.images || [])
    .filter((im) => {
      const resStr = im.width ? `${im.width}x${im.height}` : null;
      return im.badName || (domRes && resStr && resStr !== domRes);
    })
    .map((im) => im.name);
  $('btnSelectIssues').classList.toggle('hidden', issueNames.length === 0);

  let imgs = p.images || [];
  if (state.photoFilter === 'issue') {
    const issueSet = new Set(issueNames);
    imgs = imgs.filter((im) => issueSet.has(im.name));
  }

  $('galleryCountLabel').textContent = `${imgs.length} / ${p.images.length} 张`;
  syncBatchSelectionUI();

  const grid = $('photoGallery');
  if (imgs.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:24px;text-align:center">暂无匹配照片</div>`;
    return;
  }

  const checkSvg = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.5L6.7 11.7L12.8 4.8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  grid.innerHTML = imgs
    .map((im, idx) => {
      const resStr = im.width ? `${im.width}×${im.height}` : '未知尺寸';
      const isWeirdRes = domRes && im.width && `${im.width}x${im.height}` !== domRes;
      const hasIssue = im.badName || isWeirdRes;
      const isSel = state.selectedPhotos.has(im.name);
      const src = `/api/scenes/${encodeURIComponent(name)}/image/${encodeURIComponent(im.rel)}`;
      const thumb = `/api/scenes/${encodeURIComponent(name)}/thumb/${encodeURIComponent(im.rel)}?v=${Math.round(im.mtimeMs || 0)}`;
      return `
        <div class="photo-tile ${hasIssue ? 'has-issue' : ''} ${isSel ? 'selected' : ''}" style="--i:${Math.min(idx, 18)}" data-src="${src}" data-name="${escapeHtml(im.name)}">
          <img src="${thumb}" loading="lazy" decoding="async" alt="${escapeHtml(im.name)}" />
          <button class="photo-select-btn" data-sel="${escapeHtml(im.name)}" title="勾选以批量操作" aria-label="勾选照片 ${escapeHtml(im.name)}">${checkSvg}</button>
          ${hasIssue ? `<span class="photo-warn-tag">${isWeirdRes ? '异分辨率' : '命名异常'}</span>` : `<span class="photo-index-tag">#${String(idx + 1).padStart(2, '0')}</span>`}
          <button class="photo-del-btn" data-del="${escapeHtml(im.name)}" title="删除此照片" aria-label="删除照片 ${escapeHtml(im.name)}">${ICON_SVG.close}</button>
          <div class="photo-overlay">
            <span class="photo-name">${escapeHtml(im.name)}</span>
            <span class="photo-dim">${resStr} · ${fmtBytes(im.sizeBytes)}</span>
          </div>
        </div>
      `;
    })
    .join('');

  state.lightboxItems = imgs.map((im) => ({
    name: im.name,
    src: `/api/scenes/${encodeURIComponent(name)}/image/${encodeURIComponent(im.rel)}`,
  }));

  grid.querySelectorAll('.photo-tile').forEach((tile, idx) => {
    tile.addEventListener('click', (e) => {
      if (e.target.closest('.photo-del-btn') || e.target.closest('.photo-select-btn')) return;
      openLightboxAt(idx);
    });
  });

  grid.querySelectorAll('.photo-select-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const fileName = btn.dataset.sel;
      const tile = btn.closest('.photo-tile');
      if (state.selectedPhotos.has(fileName)) {
        state.selectedPhotos.delete(fileName);
        tile?.classList.remove('selected');
      } else {
        state.selectedPhotos.add(fileName);
        tile?.classList.add('selected');
      }
      syncBatchSelectionUI();
    });
  });

  grid.querySelectorAll('.photo-del-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const fileName = btn.dataset.del;
      const ok = await appleConfirm({
        eyebrow: 'Delete Photo',
        title: '删除这张照片？',
        message: `确定要从磁盘永久删除 "${fileName}" 吗？此操作无法撤销。`,
        okText: '确认删除',
        danger: true,
      });
      if (!ok) return;
      try {
        await api(`/api/scenes/${encodeURIComponent(name)}/photos/${encodeURIComponent(fileName)}`, {
          method: 'DELETE',
        });
        state.selectedPhotos.delete(fileName);
        toast(`已删除 ${fileName}`);
        await loadScenes(name);
      } catch (err) {
        toast(`删除失败: ${err.message}`, 'err');
      }
    });
  });
}

async function runPhotoFix(action, extra = {}) {
  if (!state.activeScene) return;
  try {
    toast('正在处理照片...', 'ok');
    const res = await api(`/api/scenes/${encodeURIComponent(state.activeScene)}/photos/fix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...extra }),
    });
    state.photosData = res.inspection;
    renderPhotosTab();
    await loadScenes(state.activeScene);
    toast('照片处理完成！', 'ok');
  } catch (err) {
    toast(`处理失败: ${err.message}`, 'err');
  }
}

async function uploadPhotoFiles(fileList) {
  const name = state.activeScene;
  if (!name) return;
  const files = Array.from(fileList).filter((f) => /\.(jpg|jpeg|png)$/i.test(f.name));
  if (files.length === 0) {
    toast('未检测到支持的 JPG / PNG 照片', 'err');
    return;
  }

  const bar = $('uploadProgressBar');
  const fill = $('uploadProgressFill');
  const text = $('uploadProgressText');
  bar.classList.remove('hidden');

  let done = 0;
  for (const f of files) {
    text.textContent = `导入中 ${done + 1} / ${files.length}: ${f.name}`;
    fill.style.width = `${((done + 0.5) / files.length) * 100}%`;
    try {
      await fetch(`/api/scenes/${encodeURIComponent(name)}/upload`, {
        method: 'POST',
        headers: { 'X-File-Name': encodeURIComponent(f.name) },
        body: f,
      });
    } catch (err) {
      toast(`导入 ${f.name} 失败: ${err.message}`, 'err');
    }
    done++;
    fill.style.width = `${(done / files.length) * 100}%`;
  }

  setTimeout(() => bar.classList.add('hidden'), 600);
  toast(`成功导入 ${done} 张照片`, 'ok');
  await loadScenes(name);
}

// =====================================================================
// TAB 02: Pipeline Configuration, Telemetry & SVG Charts
// =====================================================================
function syncRunTagSuggestion() {
  if (state.userEditedRunTag) return;
  const sh = $('cfgShDegree').value;
  const res = $('cfgMaxResolution').value;
  const steps = Number($('cfgTotalSteps').value || 10000);
  const kLabel = steps >= 1000 ? `${Math.round(steps / 1000)}k` : `${steps}`;
  $('cfgRunTag').value = `sh${sh}_res${res}_${kLabel}`;
}

function updatePipelineModeUI() {
  document.querySelectorAll('#runModeSwitch .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === state.runMode);
  });
  syncGlider($('runModeSwitch'));
  $('colmapConfigCard').classList.toggle('disabled-card', state.runMode === 'brush');
  $('brushConfigCard').classList.toggle('disabled-card', state.runMode === 'colmap');
}

function readPipelineConfigFromUI() {
  const totalSteps = Number($('cfgTotalSteps').value || 10000);
  const outputMode = $('cfgOutputMode').value;
  const runTag = $('cfgRunTag').value.trim() || 'exp_run';

  return {
    scene: state.activeScene,
    mode: state.runMode,
    colmapConfig: {
      matcher: $('cfgColmapMatcher').value,
      threads: Number($('cfgColmapThreads').value),
      singleCamera: $('cfgSingleCamera').checked,
    },
    brushConfig: {
      totalSteps,
      exportEvery: Number($('cfgExportEvery').value || Math.max(500, Math.floor(totalSteps / 6))),
      evalEvery: Number($('cfgEvalEvery').value || 1000),
      evalSplitEvery: Number($('cfgEvalSplit').value || 8),
      evalSaveToDisk: $('cfgSaveEvalDisk').checked,
      shDegree: Number($('cfgShDegree').value),
      maxResolution: Number($('cfgMaxResolution').value),
      maxSplats: Number($('cfgMaxSplats').value),
      refineEvery: Number($('cfgRefineEvery').value || 200),
      growthStopIter: Number($('cfgGrowthStop').value || 15000),
      ssimWeight: Number($('cfgSsimWeight').value || 0.2),
      seed: Number($('cfgSeed').value || 42),
      runId: outputMode === 'default' ? 'default' : runTag,
      label: outputMode === 'default' ? '标准输出目录' : runTag,
    },
  };
}

async function startPipelineJob() {
  if (!state.activeScene) return;
  try {
    const payload = readPipelineConfigFromUI();
    $('jobLogBox').textContent = '';
    $('logLineCount').textContent = '0 行';
    await api('/api/jobs/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    toast(`已启动任务: ${state.activeScene}`, 'ok');
  } catch (err) {
    toast(`启动失败: ${err.message}`, 'err');
  }
}

function renderQueueBanner() {
  const q = state.queue;
  const card = $('queueBannerCard');
  if (!card) return;
  if (!q || !q.items || q.items.length === 0) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const doneCount = q.items.filter((x) => x.status === 'completed').length;
  $('queueBannerTitle').textContent = `${q.suiteName || '消融队列'} · ${q.scene || ''} ${q.active ? '(运行中)' : '(已结束)'}`;
  $('queueProgressBadge').textContent = `${doneCount} / ${q.items.length}`;
  $('btnCancelQueue').classList.toggle('hidden', !q.active);

  const statusText = { pending: '排队中', running: '训练中...', completed: '完成', failed: '失败', cancelled: '已中止' };
  $('queueItemsStrip').innerHTML = q.items
    .map((it) => {
      const psnr = it.bestPsnr ? ` · ${it.bestPsnr.toFixed(2)} dB` : '';
      return `<span class="queue-item-pill ${it.status}"><span>${escapeHtml(it.label)}</span><span>${statusText[it.status] || it.status}${psnr}</span></span>`;
    })
    .join('');
}

async function startAblationSuite(suiteKey) {
  if (!state.activeScene) return;
  const baseCfg = readPipelineConfigFromUI().brushConfig;
  const steps = baseCfg.totalSteps;
  const kTag = steps >= 1000 ? `${Math.round(steps / 1000)}k` : `${steps}`;

  let suiteName = '';
  let items = [];
  if (suiteKey === 'sh') {
    suiteName = `SH 阶数消融 (${kTag})`;
    items = [0, 1, 2, 3].map((sh) => ({
      runId: `ablation_sh${sh}_${kTag}`,
      label: `SH=${sh} (${kTag})`,
      brushConfig: { ...baseCfg, shDegree: sh, evalSaveToDisk: true },
    }));
  } else if (suiteKey === 'res') {
    suiteName = `训练分辨率消融 (${kTag})`;
    items = [480, 960, 1920].map((res) => ({
      runId: `ablation_res${res}_${kTag}`,
      label: `Res=${res}px (${kTag})`,
      brushConfig: { ...baseCfg, maxResolution: res, evalSaveToDisk: true },
    }));
  } else if (suiteKey === 'splats') {
    suiteName = `高斯点上限消融 (${kTag})`;
    items = [
      { cap: 1000000, tag: '1M' },
      { cap: 3000000, tag: '3M' },
      { cap: 10000000, tag: '10M' },
    ].map(({ cap, tag }) => ({
      runId: `ablation_splats${tag}_${kTag}`,
      label: `MaxSplats=${tag} (${kTag})`,
      brushConfig: { ...baseCfg, maxSplats: cap, evalSaveToDisk: true },
    }));
  } else {
    return;
  }

  const ok = await appleConfirm({
    eyebrow: 'Ablation Queue',
    title: `启动「${suiteName}」？`,
    message: `将在场景 "${state.activeScene}" 上顺序运行 ${items.length} 组 Brush 消融实验：\n${items.map((x) => `• ${x.label} → runs/${x.runId}`).join('\n')}\n\n默认自动开启「保存 Eval 对比图」，完成后将自动生成多曲线对比图与完整对照表。`,
    okText: `开始排队 (${items.length} 组)`,
  });
  if (!ok) return;

  try {
    await api('/api/jobs/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: state.activeScene, suiteName, items }),
    });
    toast(`已启动消融队列：${suiteName}`);
  } catch (err) {
    toast(`启动队列失败: ${err.message}`, 'err');
  }
}

async function stopPipelineJob() {
  try {
    await api('/api/jobs/stop', { method: 'POST' });
    toast('已发送中止指令', 'ok');
  } catch (err) {
    toast(`中止失败: ${err.message}`, 'err');
  }
}

function updateJobUI() {
  const j = state.job || { status: 'idle' };
  const isRunning = j.status === 'running';

  // Topbar mini pill
  const pill = $('liveJobPill');
  pill.classList.toggle('hidden', !isRunning);
  if (isRunning) {
    const stepText = j.phase === 'brush_train' ? `${fmtNum(j.step)}/${fmtNum(j.totalSteps)}` : `${Math.round((j.subProgress || 0) * 100)}%`;
    $('liveJobPillText').textContent = `${j.scene} · ${stepText}`;
  }

  $('btnStartJob').classList.toggle('hidden', isRunning);
  $('btnStopJob').classList.toggle('hidden', !isRunning);

  const badge = $('jobStateBadge');
  badge.className = 'badge';
  if (isRunning) {
    badge.classList.add('badge-accent');
    badge.textContent = '运行中';
  } else if (j.status === 'completed') {
    badge.classList.add('badge-ok');
    badge.textContent = '已完成';
  } else if (j.status === 'failed') {
    badge.classList.add('badge-err');
    badge.textContent = '执行失败';
  } else if (j.status === 'cancelled') {
    badge.classList.add('badge-warn');
    badge.textContent = '已中止';
  } else {
    badge.classList.add('badge-muted');
    badge.textContent = '空闲就绪';
  }

  $('jobPhaseLabel').textContent = j.phaseLabel || '等待选择参数并启动任务';

  // Stage Stepper
  const order = ['colmap_extract', 'colmap_match', 'colmap_mapper', 'brush_train'];
  const curIdx = order.indexOf(j.phase);
  document.querySelectorAll('#stageStepper .step-pill').forEach((el) => {
    const idx = order.indexOf(el.dataset.stage);
    el.classList.remove('active', 'done');
    if (j.status === 'completed' || j.phase === 'done') {
      el.classList.add('done');
    } else if (curIdx !== -1) {
      if (idx < curIdx) el.classList.add('done');
      else if (idx === curIdx && isRunning) el.classList.add('active');
    }
  });

  // Overall progress
  let pct = 0;
  if (j.status === 'completed') pct = 100;
  else if (j.phase === 'brush_train') pct = Math.min(100, ((j.step || 0) / Math.max(1, j.totalSteps || 1)) * 100);
  else if (curIdx >= 0 && curIdx < 3) pct = Math.min(100, (j.subProgress || 0) * 100);
  const progEl = $('jobProgressBar');
  progEl.style.width = `${pct.toFixed(1)}%`;
  progEl.classList.toggle('is-running', isRunning);
  if ($('telemetryHeroCard')) {
    $('telemetryHeroCard').classList.toggle('is-active-job', isRunning);
  }

  if (isRunning || j.status === 'completed') {
    $('telStepText').textContent =
      j.phase === 'brush_train' || j.status === 'completed'
        ? `${fmtNum(j.step)} / ${fmtNum(j.totalSteps)}`
        : `${Math.round((j.subProgress || 0) * 100)}%`;
    $('telSpeedText').textContent =
      j.itPerSec > 0 ? `${j.itPerSec.toFixed(1)} it/s · 剩 ${fmtDuration(j.etaSec)}` : `已用 ${fmtDuration((Date.now() - (j.startedAt || Date.now())) / 1000)}`;
    $('telSplatsText').textContent = j.splats ? fmtNum(j.splats) : '--';
    $('telPeakPsnrText').textContent = j.bestEval ? `${j.bestEval.psnr.toFixed(2)} dB` : '-- dB';
  }

  // Update charts if live job matches active scene
  if (j.scene === state.activeScene && (isRunning || (j.evalHistory && j.evalHistory.length > 0))) {
    renderLiveCharts(j.evalHistory || [], j.splatHistory || []);
  }
}

function appendLogLine(line) {
  const box = $('jobLogBox');
  const div = document.createElement('div');
  if (line.stream === 'error' || line.text.includes('[FAIL]') || line.text.includes('[ERROR]')) {
    div.style.color = '#ff453a';
  } else if (line.text.includes('Eval iter') || line.text.startsWith('>>>')) {
    div.style.color = '#2997ff';
  } else if (line.text.includes('Done training')) {
    div.style.color = '#30d158';
  }
  div.textContent = line.text;
  box.appendChild(div);
  while (box.childElementCount > 450) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
  $('logLineCount').textContent = `${box.childElementCount} 行`;
}

function renderTelemetryAndCheckpoints() {
  const runs = state.outputsData || [];
  const sel = $('selectTelemetryRun');
  const prev = sel.value;
  if (runs.length === 0) {
    sel.innerHTML = `<option value="">暂无已保存输出</option>`;
  } else {
    sel.innerHTML = runs
      .map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.label)} (${r.checkpoints.length} PLY)</option>`)
      .join('');
    if (runs.some((r) => r.id === prev)) sel.value = prev;
  }

  const activeRun = runs.find((r) => r.id === sel.value) || runs[0] || null;
  if ($('btnDeleteRun')) {
    $('btnDeleteRun').classList.toggle('hidden', !activeRun || activeRun.id === 'default');
  }
  if (!(state.job.status === 'running' && state.job.scene === state.activeScene)) {
    renderLiveCharts(activeRun?.evalHistory || [], activeRun?.splatHistory || []);
    // Populate idle telemetry readout from selected run so switching scenes never leaves stale metrics
    if (state.job.status !== 'running') {
      const lastCk = activeRun?.checkpoints?.[activeRun.checkpoints.length - 1] || null;
      const totalSt = activeRun?.config?.totalSteps || lastCk?.step || 0;
      $('telStepText').textContent = totalSt ? `${fmtNum(lastCk?.step || totalSt)} / ${fmtNum(totalSt)}` : '0 / 0';
      $('telSpeedText').textContent = activeRun?.durationSec ? `耗时 ${activeRun.durationSec.toFixed(1)}s` : '-- it/s';
      $('telSplatsText').textContent = lastCk?.vertexCount ? fmtNum(lastCk.vertexCount) : '--';
      $('telPeakPsnrText').textContent = activeRun?.bestEval ? `${activeRun.bestEval.psnr.toFixed(2)} dB` : '-- dB';
    }
  }

  const wrap = $('checkpointsTableWrap');
  if (!activeRun || activeRun.checkpoints.length === 0) {
    wrap.innerHTML = `<div class="muted" style="padding:18px;text-align:center">当前运行目录尚无导出的 .ply 模型文件</div>`;
    return;
  }

  const bestStep = activeRun.bestEval?.step;
  wrap.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>检查点文件</th>
          <th>步数</th>
          <th>高斯数</th>
          <th>SH</th>
          <th>大小</th>
          <th>Eval (PSNR / SSIM)</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        ${activeRun.checkpoints
          .map((ck) => {
            const isPeak = bestStep !== undefined && ck.step === bestStep;
            const evalTxt = ck.psnr !== undefined
              ? `${ck.psnr.toFixed(2)} dB · ${ck.ssim !== undefined ? ck.ssim.toFixed(3) : '--'}`
              : '--';
            return `
              <tr class="${isPeak ? 'peak-row' : ''}">
                <td class="mono">${escapeHtml(ck.fileName)} ${isPeak ? '<span class="badge badge-accent">峰值</span>' : ''}</td>
                <td class="mono">${fmtNum(ck.step)}</td>
                <td class="mono">${fmtNum(ck.vertexCount)}</td>
                <td class="mono">${ck.shDegree}</td>
                <td class="mono">${fmtBytes(ck.sizeBytes)}</td>
                <td class="mono">${evalTxt}</td>
                <td>
                  <button class="accent-btn-sm" data-vp-run="${escapeHtml(activeRun.id)}" data-vp-file="${escapeHtml(ck.fileName)}">3D 预览</button>
                  <button class="ghost-btn-sm" data-brush-run="${escapeHtml(activeRun.id)}" data-brush-file="${escapeHtml(ck.fileName)}">Brush</button>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;

  wrap.querySelectorAll('[data-vp-file]').forEach((b) => {
    b.addEventListener('click', () => openPlyInViewport(b.dataset.vpRun, b.dataset.vpFile));
  });
  wrap.querySelectorAll('[data-brush-file]').forEach((b) => {
    b.addEventListener('click', () => launchBrushViewer(state.activeScene, b.dataset.brushRun, b.dataset.brushFile));
  });
}

function buildLineChartSvg(points, { valueKey, labelFmt, color, peakMode = 'max', emptyText }) {
  if (!points || points.length === 0) {
    return `<div class="muted">${emptyText}</div>`;
  }
  const W = 460;
  const H = 188;
  const pad = { l: 46, r: 18, t: 22, b: 26 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const xs = points.map((p) => p.step);
  const ys = points.map((p) => p[valueKey]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs, minX + 1);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  if (Math.abs(maxY - minY) < 1e-6) {
    minY -= 1;
    maxY += 1;
  } else {
    const margin = (maxY - minY) * 0.14;
    minY -= margin;
    maxY += margin;
  }

  const px = (x) => pad.l + ((x - minX) / (maxX - minX)) * plotW;
  const py = (y) => pad.t + plotH - ((y - minY) / (maxY - minY)) * plotH;

  const coords = points.map((p, idx) => ({ idx, x: px(p.step), y: py(p[valueKey]), raw: p }));
  const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaD = `${pathD} L${coords[coords.length - 1].x.toFixed(1)},${(pad.t + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(pad.t + plotH).toFixed(1)} Z`;

  let peakPt = coords[0];
  for (const c of coords) {
    if (peakMode === 'max' ? c.raw[valueKey] > peakPt.raw[valueKey] : c.raw[valueKey] < peakPt.raw[valueKey]) {
      peakPt = c;
    }
  }

  const isDark = getThemeMode() === 'dark';
  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';
  const axisFill = isDark ? '#a1a1a6' : '#6e6e73';
  const peakBg = isDark ? '#161617' : '#ffffff';
  const peakText = isDark ? '#f5f5f7' : '#1d1d1f';

  const gradId = `g_${valueKey}_${Math.random().toString(36).slice(2, 7)}`;
  const gridLines = [0, 0.5, 1].map((t) => {
    const y = pad.t + plotH * t;
    const val = maxY - (maxY - minY) * t;
    return `
      <line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="${gridStroke}" />
      <text x="${pad.l - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="${axisFill}" font-size="10" font-family="Cascadia Mono, Consolas, monospace">${labelFmt(val)}</text>
    `;
  });

  const xLabels = [coords[0], coords[coords.length - 1]].map((c) => {
    const s = c.raw.step >= 1000 ? `${(c.raw.step / 1000).toFixed(1)}k` : `${c.raw.step}`;
    return `<text x="${c.x.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="${axisFill}" font-size="10" font-family="Cascadia Mono, Consolas, monospace">${s}</text>`;
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="none">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.18" />
          <stop offset="100%" stop-color="${color}" stop-opacity="0.0" />
        </linearGradient>
      </defs>
      ${gridLines.join('')}
      ${xLabels.join('')}
      <path class="chart-area-path" d="${areaD}" fill="url(#${gradId})" />
      <path class="chart-line-path" d="${pathD}" fill="none" stroke="${color}" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" />
      ${coords
        .map(
          (c, i) =>
            `<circle class="chart-dot" data-dot-idx="${i}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.8" fill="${color}" />` +
            `<circle class="chart-hit" data-dot-idx="${i}" data-step="${c.raw.step}" data-val="${labelFmt(c.raw[valueKey])}" data-ssim="${c.raw.ssim !== undefined ? c.raw.ssim.toFixed(3) : ''}" data-px="${((c.x / W) * 100).toFixed(2)}" data-py="${((c.y / H) * 100).toFixed(2)}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="10" fill="transparent" style="cursor:crosshair" />`
        )
        .join('')}
      <circle cx="${peakPt.x.toFixed(1)}" cy="${peakPt.y.toFixed(1)}" r="4.8" fill="${peakBg}" stroke="${color}" stroke-width="2.2" />
      <text x="${Math.min(W - 44, Math.max(pad.l + 32, peakPt.x)).toFixed(1)}" y="${Math.max(13, peakPt.y - 10).toFixed(1)}" text-anchor="middle" fill="${peakText}" font-size="10.5" font-weight="600" font-family="Cascadia Mono, Consolas, monospace">PEAK ${labelFmt(peakPt.raw[valueKey])}</text>
    </svg>
    <div class="chart-tooltip"></div>
  `;
}

function attachChartTooltips(container, unitLabel) {
  const tip = container.querySelector('.chart-tooltip');
  if (!tip) return;
  container.querySelectorAll('.chart-hit').forEach((hit) => {
    const dot = container.querySelector(`.chart-dot[data-dot-idx="${hit.dataset.dotIdx}"]`);
    hit.addEventListener('mouseenter', () => {
      const ssimTxt = hit.dataset.ssim ? ` · SSIM ${hit.dataset.ssim}` : '';
      tip.textContent = `Step ${fmtNum(hit.dataset.step)} · ${hit.dataset.val}${unitLabel}${ssimTxt}`;
      tip.style.left = `${hit.dataset.px}%`;
      tip.style.top = `${hit.dataset.py}%`;
      tip.classList.add('visible');
      if (dot) dot.setAttribute('r', '5');
    });
    hit.addEventListener('mouseleave', () => {
      tip.classList.remove('visible');
      if (dot) dot.setAttribute('r', '2.8');
    });
  });
}

function renderLiveCharts(evalHistory, splatHistory) {
  const isDark = getThemeMode() === 'dark';
  const psnrColor = isDark ? '#2997ff' : '#0071e3';
  const splatColor = isDark ? '#30d158' : '#248a3d';

  if (evalHistory.length > 0) {
    const best = evalHistory.reduce((a, b) => (b.psnr > a.psnr ? b : a), evalHistory[0]);
    $('chartPsnrPeak').textContent = `峰值 ${best.psnr.toFixed(2)} dB @ ${best.step} 步 (SSIM ${best.ssim.toFixed(3)})`;
  } else {
    $('chartPsnrPeak').textContent = '暂无 Eval 曲线（旧运行未存元数据或尚在启动中）';
  }
  const psnrWrap = $('psnrChartWrap');
  psnrWrap.innerHTML = buildLineChartSvg(evalHistory, {
    valueKey: 'psnr',
    labelFmt: (v) => v.toFixed(2),
    color: psnrColor,
    emptyText: '等待 Eval PSNR 数据...',
  });
  attachChartTooltips(psnrWrap, ' dB');

  if (splatHistory.length > 0) {
    const latest = splatHistory[splatHistory.length - 1];
    $('chartSplatMax').textContent = `当前 ${fmtNum(latest.splats)} 高斯`;
  } else {
    $('chartSplatMax').textContent = '等待采样数据';
  }
  const splatWrap = $('splatChartWrap');
  splatWrap.innerHTML = buildLineChartSvg(splatHistory, {
    valueKey: 'splats',
    labelFmt: (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : `${Math.round(v / 1000)}K`),
    color: splatColor,
    emptyText: '等待高斯点增长数据...',
  });
  attachChartTooltips(splatWrap, ' splats');
}

// =====================================================================
// TAB 03: Built-in 3D Viewport
// =====================================================================
function ensureViewportInit() {
  if (state.viewport) return;
  try {
    state.viewport = new StudioViewport3D($('glCanvas'), {
      onStats: (st) => {
        const modeTxt = st.mode === 'splat' ? '3D Splat' : st.mode === 'points' ? '点中心' : '稀疏点云';
        $('vpStatsBadge').textContent = `${st.fps} FPS · ${modeTxt} · 渲染 ${fmtNum(st.splatCount)}/${fmtNum(st.totalPlySplats)} 高斯 · ${st.frustumCount} 相机`;
      },
      onCameraSelect: (frustum) => {
        state.selectedCameraFrustum = frustum;
        $('vpCamName').textContent = frustum.name;
        $('vpCamObs').textContent = `${fmtNum(frustum.numPoints2D)} 2D 特征点`;
        $('vpCamThumb').src = `/api/scenes/${encodeURIComponent(state.activeScene)}/thumb/${encodeURIComponent(frustum.name)}`;
        $('vpCameraCard').classList.remove('hidden');
      },
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function openPlyInViewport(runId, fileName) {
  switchTab('viewport');
  ensureViewportInit();
  if (state.viewport) {
    state.viewport.setMode('splat');
    syncVpModeButtons('splat');
  }
  await refreshViewportForScene({ runId, fileName });
}

async function refreshViewportForScene(override = null) {
  const scene = state.activeScene;
  if (!scene || !state.viewport) return;

  const runs = state.outputsData || [];
  const runSel = $('vpRunSelect');
  const plySel = $('vpPlySelect');

  if (runs.length === 0) {
    runSel.innerHTML = `<option value="">无输出批次</option>`;
    plySel.innerHTML = `<option value="">无 PLY 模型</option>`;
    state.viewport.clearSplats();
  } else {
    runSel.innerHTML = runs.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.label)}</option>`).join('');
    if (override?.runId && runs.some((r) => r.id === override.runId)) {
      runSel.value = override.runId;
    }
    const chosenRun = runs.find((r) => r.id === runSel.value) || runs[0];
    const cks = chosenRun?.checkpoints || [];
    plySel.innerHTML = cks
      .map((c) => {
        const psnrNote = c.psnr !== undefined ? ` · ${c.psnr.toFixed(1)}dB` : '';
        return `<option value="${escapeHtml(c.fileName)}">${escapeHtml(c.fileName)} (${fmtNum(c.vertexCount)}${psnrNote})</option>`;
      })
      .join('');

    if (override?.fileName && cks.some((c) => c.fileName === override.fileName)) {
      plySel.value = override.fileName;
    } else if (chosenRun?.bestEval) {
      const peak = cks.find((c) => c.step === chosenRun.bestEval.step);
      if (peak) plySel.value = peak.fileName;
      else if (cks.length > 0) plySel.value = cks[cks.length - 1].fileName;
    } else if (cks.length > 0) {
      plySel.value = cks[cks.length - 1].fileName;
    }
  }

  // Load sparse camera frustums + points if available
  let sparseData = state.sparseCache.get(scene);
  if (sparseData === undefined) {
    try {
      sparseData = await api(`/api/scenes/${encodeURIComponent(scene)}/sparse`);
      state.sparseCache.set(scene, sparseData);
    } catch {
      sparseData = null;
      state.sparseCache.set(scene, null);
    }
  }
  state.viewport.loadSparseData(sparseData);

  await loadSelectedPlyIntoViewport(sparseData);
}

async function loadSelectedPlyIntoViewport(sparseData = null) {
  const scene = state.activeScene;
  const runId = $('vpRunSelect').value;
  const fileName = $('vpPlySelect').value;
  const maxSplats = Number($('vpBudgetSelect').value || 400000);

  if (!scene || !runId || !fileName) {
    if (sparseData?.viewDefaults) {
      state.viewport.setMode('sparse');
      syncVpModeButtons('sparse');
      state.viewport.setDefaultCamera({
        target: sparseData.viewDefaults.target,
        up: sparseData.viewDefaults.avgUp,
        eye: sparseData.viewDefaults.avgCamCenter,
        radius: sparseData.viewDefaults.radius,
      });
    }
    return;
  }

  const cacheKey = `${scene}|${runId}|${fileName}|${maxSplats}`;
  if (state.viewportLoadedKey === cacheKey) return;

  $('vpLoadingText').textContent = `正在加载 ${fileName}...`;
  $('vpLoadingOverlay').classList.remove('hidden');

  try {
    const url = `/api/ply-preview?scene=${encodeURIComponent(scene)}&run=${encodeURIComponent(runId)}&file=${encodeURIComponent(fileName)}&maxSplats=${maxSplats}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('加载 PLY 失败');
    const buf = await res.arrayBuffer();
    const info = state.viewport.loadPackedSplats(buf);
    state.viewportLoadedKey = cacheKey;

    const sp = sparseData !== null ? sparseData : state.sparseCache.get(scene);
    if (sp?.viewDefaults) {
      state.viewport.setDefaultCamera({
        target: sp.viewDefaults.target,
        up: sp.viewDefaults.avgUp,
        eye: sp.viewDefaults.avgCamCenter,
        radius: sp.viewDefaults.radius,
      });
    } else {
      state.viewport.setDefaultCamera({
        target: info.center,
        up: [0, -1, 0],
        eye: [info.center[0], info.center[1] - info.radius * 0.25, info.center[2] - info.radius * 1.4],
        radius: info.radius,
      });
    }
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    $('vpLoadingOverlay').classList.add('hidden');
  }
}

function syncVpModeButtons(mode) {
  document.querySelectorAll('#vpModeSwitch .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.vpmode === mode);
  });
  syncGlider($('vpModeSwitch'));
}

// =====================================================================
// TAB 04: Eval Split Slider, Ablation Matrix & Report
// =====================================================================
function formatInlineMd(raw) {
  let s = escapeHtml(raw);
  // Pretty typographic math rendering (zero external CDN required)
  s = s.replace(/\$([^$]+)\$/g, (_, expr) => {
    const pretty = expr
      .replace(/\\Sigma'/g, 'Σ′')
      .replace(/\\Sigma/g, 'Σ')
      .replace(/\\alpha/g, 'α')
      .replace(/\^T/g, 'ᵀ');
    return `<span class="math-inline">${pretty}</span>`;
  });
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return s;
}

function renderMarkdownToRichHtml(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Headings
    const hm = line.match(/^(#{1,3})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${formatInlineMd(hm[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // Blockquote group
    if (line.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].startsWith('>')) {
        qLines.push(`<p>${formatInlineMd(lines[i].replace(/^>\s?/, ''))}</p>`);
        i++;
      }
      out.push(`<blockquote>${qLines.join('')}</blockquote>`);
      continue;
    }

    // Markdown Table
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|\s*[-:]+/.test(lines[i + 1].trim())) {
      const parseCells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const headers = parseCells(line);
      i += 2; // skip header & separator
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseCells(lines[i]));
        i++;
      }
      out.push(`
        <div class="rich-table-wrap">
          <table>
            <thead><tr>${headers.map((h) => `<th>${formatInlineMd(h)}</th>`).join('')}</tr></thead>
            <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${formatInlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      `);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMd(lines[i].replace(/^\d+\.\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMd(lines[i].replace(/^[-*]\s+/, ''))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    out.push(`<p>${formatInlineMd(line)}</p>`);
    i++;
  }
  return out.join('\n');
}

function buildStandalonePrintableHtml(sceneName, richBodyHtml, chartSvgMarkup = '') {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>3DGS 实验报告 — ${escapeHtml(sceneName)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 48px 24px 80px; background: #f5f5f7; color: #1d1d1f;
    font-family: "SF Pro Text", "Segoe UI Variable Text", "Noto Sans SC", -apple-system, sans-serif;
    font-size: 15px; line-height: 1.68; -webkit-font-smoothing: antialiased;
  }
  .toolbar {
    max-width: 900px; margin: 0 auto 20px; display: flex; align-items: center; justify-content: space-between;
  }
  .toolbar-note { font-size: 13px; color: #6e6e73; }
  .print-btn {
    padding: 9px 20px; border-radius: 9999px; border: none; background: #0071e3; color: #fff;
    font-size: 13.5px; cursor: pointer; font-family: inherit;
  }
  .print-btn:hover { background: #0077ed; }
  .paper {
    max-width: 900px; margin: 0 auto; padding: 48px 54px; background: #ffffff;
    border-radius: 22px; border: 1px solid rgba(0,0,0,0.08);
    box-shadow: 0 18px 48px rgba(0,0,0,0.06);
  }
  h1 { margin: 0 0 16px; font-family: "SF Pro Display", "Segoe UI Variable Display", "Myriad Pro", "Noto Sans SC", sans-serif; font-size: 30px; font-weight: 600; letter-spacing: -0.028em; line-height: 1.15; }
  h2 { margin: 32px 0 14px; padding-bottom: 8px; border-bottom: 1px solid rgba(0,0,0,0.09); font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
  h3 { margin: 22px 0 10px; font-size: 16px; font-weight: 600; }
  blockquote { margin: 12px 0 18px; padding: 12px 18px; border-left: 3px solid #0071e3; background: rgba(0,113,227,0.06); border-radius: 0 10px 10px 0; font-family: "New York", "Minion Pro", "Noto Serif SC", Georgia, serif; font-size: 14px; color: #333336; }
  blockquote p { margin: 2px 0; }
  code { font-family: "SF Mono", "Cascadia Mono", Consolas, monospace; font-size: 0.9em; padding: 2px 6px; border-radius: 6px; background: #f5f5f7; }
  .math-inline { font-family: "New York", "Minion Pro", "Noto Serif SC", Georgia, serif; font-style: italic; }
  .rich-table-wrap { margin: 14px 0 20px; overflow-x: auto; border-radius: 14px; border: 1px solid rgba(0,0,0,0.09); }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; padding: 10px 12px; font-size: 11.5px; font-weight: 600; color: #6e6e73; background: #fafafc; border-bottom: 1px solid rgba(0,0,0,0.12); white-space: nowrap; }
  td { padding: 9px 12px; border-bottom: 1px solid rgba(0,0,0,0.06); color: #333336; font-variant-numeric: tabular-nums; }
  tbody tr:last-child td { border-bottom: none; }
  ol, ul { padding-left: 22px; display: flex; flex-direction: column; gap: 9px; color: #333336; }
  strong { color: #1d1d1f; font-weight: 600; }
  .chart-box { margin: 20px 0 24px; padding: 16px; border-radius: 14px; border: 1px solid rgba(0,0,0,0.08); background: #ffffff; }
  @media print {
    body { background: #ffffff; padding: 0; }
    .toolbar { display: none; }
    .paper { max-width: none; padding: 18px 24px; border: none; box-shadow: none; border-radius: 0; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <span class="toolbar-note">SplatForge 3DGS Studio · 可直接用浏览器打开阅读，或点击右侧按钮打印 / 另存为 PDF</span>
    <button class="print-btn" onclick="window.print()">打印 / 另存为 PDF</button>
  </div>
  <article class="paper">
    ${richBodyHtml}
    ${chartSvgMarkup ? `<h2>5. 多实验 Eval PSNR 收敛对比曲线</h2><div class="chart-box">${chartSvgMarkup}</div>` : ''}
  </article>
</body>
</html>`;
}

async function refreshReportTab() {
  const scene = state.activeScene;
  if (!scene) return;

  renderEvalComparisonSelectors();
  renderMultiRunChart();
  renderAblationTable();

  try {
    const rep = await api(`/api/scenes/${encodeURIComponent(scene)}/report`);
    state.reportData = rep;
    $('reportMarkdownPreview').textContent = rep.markdown;
    if ($('reportRichPreview')) {
      $('reportRichPreview').innerHTML = renderMarkdownToRichHtml(rep.markdown);
    }
    if ($('reportLineCount')) {
      $('reportLineCount').textContent = `${rep.markdown.split('\n').length} 行`;
    }
  } catch (err) {
    $('reportMarkdownPreview').textContent = `生成报告失败: ${err.message}`;
    if ($('reportRichPreview')) {
      $('reportRichPreview').innerHTML = `<p class="muted">生成报告失败: ${escapeHtml(err.message)}</p>`;
    }
  }
}

const MULTI_CHART_PALETTE_LIGHT = ['#0071e3', '#248a3d', '#d97706', '#9333ea', '#d70015', '#0284c7'];
const MULTI_CHART_PALETTE_DARK = ['#2997ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff453a', '#64d2ff'];

function renderMultiRunChart() {
  const wrap = $('multiPsnrChartWrap');
  const legend = $('multiChartLegend');
  const exportBtn = $('btnExportMultiSvg');
  if (!wrap || !legend) return;

  const runsWithEval = (state.outputsData || []).filter((r) => r.evalHistory && r.evalHistory.length > 0);
  if (runsWithEval.length === 0) {
    legend.innerHTML = '';
    exportBtn?.classList.add('hidden');
    wrap.innerHTML = `<div class="muted" style="text-align:center">暂无带 Eval 元数据的运行记录；在「02 训练控制台」运行单次训练或一键消融队列后，将自动绘制多实验对比曲线。</div>`;
    return;
  }

  exportBtn?.classList.remove('hidden');
  const isDark = getThemeMode() === 'dark';
  const palette = isDark ? MULTI_CHART_PALETTE_DARK : MULTI_CHART_PALETTE_LIGHT;

  legend.innerHTML = runsWithEval
    .map((r, i) => {
      const col = palette[i % palette.length];
      const dimmed = state.hiddenMultiRuns.has(r.id);
      const peak = r.bestEval ? ` ${r.bestEval.psnr.toFixed(2)}dB` : '';
      return `<button class="legend-pill ${dimmed ? 'dimmed' : ''}" data-toggle-run="${escapeHtml(r.id)}"><span class="legend-swatch" style="background:${col}"></span><span>${escapeHtml(r.label)}${peak}</span></button>`;
    })
    .join('');

  legend.querySelectorAll('[data-toggle-run]').forEach((b) => {
    b.addEventListener('click', () => {
      const rid = b.dataset.toggleRun;
      if (state.hiddenMultiRuns.has(rid)) state.hiddenMultiRuns.delete(rid);
      else state.hiddenMultiRuns.add(rid);
      renderMultiRunChart();
    });
  });

  const visibleRuns = runsWithEval
    .map((r, i) => ({ run: r, color: palette[i % palette.length] }))
    .filter(({ run }) => !state.hiddenMultiRuns.has(run.id));

  if (visibleRuns.length === 0) {
    wrap.innerHTML = `<div class="muted">点击上方图例重新显示实验曲线</div>`;
    return;
  }

  const W = 920;
  const H = 248;
  const pad = { l: 54, r: 24, t: 22, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const allPts = visibleRuns.flatMap(({ run }) => run.evalHistory);
  const minX = Math.min(...allPts.map((p) => p.step));
  const maxX = Math.max(...allPts.map((p) => p.step), minX + 1);
  let minY = Math.min(...allPts.map((p) => p.psnr));
  let maxY = Math.max(...allPts.map((p) => p.psnr));
  const margin = Math.max(0.5, (maxY - minY) * 0.14);
  minY -= margin;
  maxY += margin;

  const px = (x) => pad.l + ((x - minX) / (maxX - minX)) * plotW;
  const py = (y) => pad.t + plotH - ((y - minY) / (maxY - minY)) * plotH;

  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';
  const axisFill = isDark ? '#a1a1a6' : '#6e6e73';
  const peakBg = isDark ? '#161617' : '#ffffff';

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = pad.t + plotH * t;
    const val = maxY - (maxY - minY) * t;
    return `
      <line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="${gridStroke}" />
      <text x="${pad.l - 9}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${axisFill}" font-size="10.5" font-family="Cascadia Mono, Consolas, monospace">${val.toFixed(1)}</text>
    `;
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const step = Math.round(minX + (maxX - minX) * t);
    const x = px(step);
    const lbl = step >= 1000 ? `${(step / 1000).toFixed(1)}k` : `${step}`;
    return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="${axisFill}" font-size="10.5" font-family="Cascadia Mono, Consolas, monospace">${lbl}</text>`;
  });

  const seriesSvg = visibleRuns
    .map(({ run, color }) => {
      const coords = run.evalHistory.map((p) => ({ x: px(p.step), y: py(p.psnr), raw: p }));
      const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
      const peak = coords.reduce((a, b) => (b.raw.psnr > a.raw.psnr ? b : a), coords[0]);
      return `
        <path class="chart-line-path" d="${pathD}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
        ${coords
          .map(
            (c) =>
              `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.6" fill="${color}" />` +
              `<circle class="multi-hit" data-run="${escapeHtml(run.label)}" data-step="${c.raw.step}" data-psnr="${c.raw.psnr.toFixed(2)}" data-ssim="${c.raw.ssim !== undefined ? c.raw.ssim.toFixed(3) : ''}" data-px="${((c.x / W) * 100).toFixed(2)}" data-py="${((c.y / H) * 100).toFixed(2)}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="9" fill="transparent" style="cursor:crosshair" />`
          )
          .join('')}
        <circle cx="${peak.x.toFixed(1)}" cy="${peak.y.toFixed(1)}" r="4.6" fill="${peakBg}" stroke="${color}" stroke-width="2.2" />
      `;
    })
    .join('');

  wrap.innerHTML = `
    <svg id="multiPsnrSvg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" height="100%">
      <rect width="${W}" height="${H}" fill="${isDark ? '#161617' : '#ffffff'}" rx="12" />
      ${yTicks.join('')}
      ${xTicks.join('')}
      <text x="14" y="${(pad.t + plotH / 2).toFixed(1)}" transform="rotate(-90 14 ${(pad.t + plotH / 2).toFixed(1)})" text-anchor="middle" fill="${axisFill}" font-size="10.5" font-family="Cascadia Mono, Consolas, monospace">PSNR (dB)</text>
      ${seriesSvg}
    </svg>
    <div class="chart-tooltip"></div>
  `;

  const tip = wrap.querySelector('.chart-tooltip');
  wrap.querySelectorAll('.multi-hit').forEach((hit) => {
    hit.addEventListener('mouseenter', () => {
      const ssim = hit.dataset.ssim ? ` · SSIM ${hit.dataset.ssim}` : '';
      tip.textContent = `${hit.dataset.run} · Step ${fmtNum(hit.dataset.step)} · ${hit.dataset.psnr} dB${ssim}`;
      tip.style.left = `${hit.dataset.px}%`;
      tip.style.top = `${hit.dataset.py}%`;
      tip.classList.add('visible');
    });
    hit.addEventListener('mouseleave', () => tip.classList.remove('visible'));
  });
}

function renderEvalComparisonSelectors() {
  const runs = (state.outputsData || []).filter((r) => r.evalFolders && r.evalFolders.length > 0);
  const runSel = $('evalRunSelect');
  const stepSel = $('evalStepSelect');
  const imgSel = $('evalImgSelect');

  if (runs.length === 0) {
    runSel.innerHTML = `<option value="">无 Eval 图像</option>`;
    stepSel.innerHTML = '';
    imgSel.innerHTML = '';
    $('evalEmptyPrompt').classList.remove('hidden');
    $('evalSliderStage').classList.add('hidden');
    $('evalPairScore').classList.add('hidden');
    return;
  }

  $('evalEmptyPrompt').classList.add('hidden');
  $('evalSliderStage').classList.remove('hidden');

  const prevRun = runSel.value;
  runSel.innerHTML = runs.map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.label)}</option>`).join('');
  if (runs.some((r) => r.id === prevRun)) runSel.value = prevRun;

  updateEvalStepOptions();
}

function updateEvalStepOptions() {
  const run = (state.outputsData || []).find((r) => r.id === $('evalRunSelect').value);
  const stepSel = $('evalStepSelect');
  if (!run || !run.evalFolders.length) return;

  const folders = run.evalFolders;
  stepSel.innerHTML = folders
    .map((f) => `<option value="${escapeHtml(f.folder)}">${escapeHtml(f.folder)} (${f.images.length} 张)</option>`)
    .join('');
  stepSel.value = folders[folders.length - 1].folder;
  updateEvalImageOptions();
}

function updateEvalImageOptions() {
  const run = (state.outputsData || []).find((r) => r.id === $('evalRunSelect').value);
  const folderObj = run?.evalFolders.find((f) => f.folder === $('evalStepSelect').value);
  const imgSel = $('evalImgSelect');
  if (!folderObj) return;

  imgSel.innerHTML = folderObj.images.map((im) => `<option value="${escapeHtml(im)}">${escapeHtml(im)}</option>`).join('');

  // Show PSNR badge if available
  const ev = run.evalHistory?.find((e) => e.step === folderObj.step);
  if (ev) {
    $('evalPairScore').textContent = `Step ${ev.step} · PSNR ${ev.psnr.toFixed(2)} dB · SSIM ${ev.ssim.toFixed(3)}`;
    $('evalPairScore').classList.remove('hidden');
  } else {
    $('evalPairScore').classList.add('hidden');
  }

  loadEvalSplitImages();
}

function loadEvalSplitImages() {
  const scene = state.activeScene;
  const runId = $('evalRunSelect').value;
  const folder = $('evalStepSelect').value;
  const file = $('evalImgSelect').value;
  if (!scene || !runId || !folder || !file) return;

  $('evalImgRender').src = `/api/eval-image?scene=${encodeURIComponent(scene)}&run=${encodeURIComponent(runId)}&folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(file)}`;

  // Match GT filename case-insensitively by stem in photosData.images
  const stem = file.replace(/\.[^.]+$/, '').toLowerCase();
  const gtMatch = state.photosData?.images?.find((im) => im.name.replace(/\.[^.]+$/, '').toLowerCase() === stem);
  if (gtMatch) {
    $('evalImgGt').src = `/api/scenes/${encodeURIComponent(scene)}/image/${encodeURIComponent(gtMatch.rel)}`;
  } else {
    $('evalImgGt').src = '';
  }
}

function renderAblationTable() {
  const runs = state.outputsData || [];
  const wrap = $('ablationTableWrap');
  if (runs.length === 0) {
    wrap.innerHTML = `<div class="muted" style="padding:18px;text-align:center">当前场景尚无运行记录</div>`;
    return;
  }

  let globalBest = -Infinity;
  for (const r of runs) {
    if (r.bestEval && r.bestEval.psnr > globalBest) globalBest = r.bestEval.psnr;
  }

  wrap.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>实验 / 批次</th>
          <th>总步数</th>
          <th>SH 阶数</th>
          <th>最大分辨率</th>
          <th>高斯上限</th>
          <th>峰值 PSNR</th>
          <th>对应 SSIM</th>
          <th>峰值步数</th>
          <th>最终点数</th>
          <th>训练耗时</th>
        </tr>
      </thead>
      <tbody>
        ${runs
          .map((r) => {
            const c = r.config || {};
            const lastCk = r.checkpoints[r.checkpoints.length - 1];
            const isGlobalBest = r.bestEval && Math.abs(r.bestEval.psnr - globalBest) < 1e-6;
            return `
              <tr class="${isGlobalBest ? 'peak-row' : ''}">
                <td class="mono">${escapeHtml(r.label)} ${isGlobalBest ? '<span class="badge badge-accent">最优</span>' : ''}</td>
                <td class="mono">${c.totalSteps ? fmtNum(c.totalSteps) : fmtNum(lastCk?.step)}</td>
                <td class="mono">${c.shDegree ?? lastCk?.shDegree ?? '-'}</td>
                <td class="mono">${c.maxResolution ? c.maxResolution + ' px' : '-'}</td>
                <td class="mono">${c.maxSplats ? (c.maxSplats / 1e6).toFixed(1) + 'M' : '-'}</td>
                <td class="mono">${r.bestEval ? r.bestEval.psnr.toFixed(2) + ' dB' : '--'}</td>
                <td class="mono">${r.bestEval ? r.bestEval.ssim.toFixed(3) : '--'}</td>
                <td class="mono">${r.bestEval ? fmtNum(r.bestEval.step) : '--'}</td>
                <td class="mono">${lastCk ? fmtNum(lastCk.vertexCount) : '--'}</td>
                <td class="mono">${r.durationSec ? r.durationSec.toFixed(1) + ' s' : '--'}</td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

// =====================================================================
// Native External Launchers
// =====================================================================
async function launchBrushViewer(scene, run, file) {
  try {
    await api('/api/launch/brush-viewer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene, run, file }),
    });
    toast(`已调用 Brush 原生查看器打开 ${file}`);
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function launchColmapGui(scene) {
  try {
    toast(`正在启动 COLMAP GUI（${scene}），请稍候 1–2 秒...`);
    await api('/api/launch/colmap-gui', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene }),
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function openExplorer(scene = null, target = 'images') {
  try {
    await api('/api/launch/explorer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene, target }),
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =====================================================================
// Event Bindings & Startup
// =====================================================================
async function extractDroppedFiles(dataTransfer) {
  const items = dataTransfer?.items ? Array.from(dataTransfer.items) : [];
  if (items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const out = [];
    const walkEntry = (entry) =>
      new Promise((resolve) => {
        if (entry.isFile) {
          entry.file((f) => {
            out.push(f);
            resolve();
          }, () => resolve());
        } else if (entry.isDirectory) {
          const reader = entry.createReader();
          const readAll = () => {
            reader.readEntries(async (entries) => {
              if (!entries.length) return resolve();
              for (const sub of entries) await walkEntry(sub);
              readAll();
            }, () => resolve());
          };
          readAll();
        } else {
          resolve();
        }
      });
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) await walkEntry(entry);
    }
    if (out.length > 0) return out;
  }
  return Array.from(dataTransfer?.files || []);
}

function bindEvents() {
  // Topbar & Sidebar
  $('btnToggleSidebar').addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
    setTimeout(syncAllGliders, 370);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('liveJobPill').addEventListener('click', () => switchTab('pipeline'));
  $('btnCaptureGuide').addEventListener('click', () => openModal('modalCaptureGuide'));
  $('btnThemeToggle').addEventListener('click', () => {
    applyTheme(getThemeMode() === 'dark' ? 'light' : 'dark');
  });
  $('btnOpenRoot').addEventListener('click', () => openExplorer(null));
  $('btnOpenToolsDir').addEventListener('click', () => openExplorer(null, 'tools'));
  $('btnDismissSetupBanner').addEventListener('click', () => {
    setupBannerDismissed = true;
    $('setupBanner').classList.add('hidden');
  });
  $('btnShutdownServer').addEventListener('click', async () => {
    const ok = await appleConfirm({
      eyebrow: 'Studio Server',
      title: '停止后台服务？',
      message: '确定要关闭 SplatForge 本地后台服务吗？\n正在运行的训练或消融队列任务也会被同步中止。',
      okText: '停止服务',
      danger: true,
    });
    if (!ok) return;
    try {
      await api('/api/server/shutdown', { method: 'POST' });
      toast('后台服务已关闭，可以关闭本窗口');
      setTimeout(() => window.close(), 350);
    } catch {
      window.close();
    }
  });
  $('sceneSearchInput').addEventListener('input', () => {
    const q = $('sceneSearchInput').value.trim().toLowerCase();
    renderSceneList(q ? state.scenes.filter((s) => s.name.toLowerCase().includes(q)) : state.scenes);
  });

  // Apple Confirm Modal bindings
  $('btnConfirmOk').addEventListener('click', () => settleConfirm(true));
  $('btnConfirmCancel').addEventListener('click', () => settleConfirm(false));
  $('btnConfirmCancelX').addEventListener('click', () => settleConfirm(false));

  // Modals close
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) {
        if (bd.id === 'modalConfirm') settleConfirm(false);
        else closeModal(bd.id);
      }
    });
  });

  // New Scene Modal
  const openCreate = () => {
    $('inputNewSceneName').value = '';
    $('newSceneError').classList.add('hidden');
    openModal('modalNewScene');
    setTimeout(() => $('inputNewSceneName').focus(), 40);
  };
  $('btnNewScene').addEventListener('click', openCreate);
  $('btnEmptyCreate').addEventListener('click', openCreate);

  $('inputNewSceneName').addEventListener('input', () => {
    const val = $('inputNewSceneName').value.trim();
    const errEl = $('newSceneError');
    if (val && !/^[A-Za-z0-9_-]+$/.test(val)) {
      errEl.textContent = '仅支持英文字母、数字、下划线(_)和短横线(-)，不能含中文或空格。';
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  });

  const confirmCreateScene = async () => {
    const name = $('inputNewSceneName').value.trim();
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      $('newSceneError').textContent = '请输入合法英文场景名';
      $('newSceneError').classList.remove('hidden');
      return;
    }
    try {
      await api('/api/scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      closeModal('modalNewScene');
      toast(`已创建场景 "${name}"，可以直接拖拽照片导入`);
      await loadScenes(name);
      switchTab('photos');
    } catch (err) {
      $('newSceneError').textContent = err.message;
      $('newSceneError').classList.remove('hidden');
    }
  };
  $('btnConfirmNewScene').addEventListener('click', confirmCreateScene);
  $('inputNewSceneName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmCreateScene();
  });

  // Tab 01: Photos, Batch Delete & Scene Lifecycle
  $('btnDeleteScene').addEventListener('click', async () => {
    const name = state.activeScene;
    if (!name) return;
    const ok = await appleConfirm({
      eyebrow: 'Danger · Delete Scene',
      title: `彻底删除场景 "${name}"？`,
      message: `将永久移除 ${state.rootDir}\\data\\${name} 与 ${state.rootDir}\\output\\${name} 下的全部照片、位姿与 PLY 模型文件。\n此操作不可恢复，请确认！`,
      okText: '永久删除场景',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/scenes/${encodeURIComponent(name)}`, { method: 'DELETE' });
      state.activeScene = null;
      state.sparseCache.delete(name);
      toast(`已彻底删除场景 "${name}"`);
      await loadScenes();
    } catch (err) {
      toast(`删除场景失败: ${err.message}`, 'err');
    }
  });

  $('btnSelectIssues').addEventListener('click', () => {
    const p = state.photosData;
    if (!p) return;
    const domRes = p.resolutions[0]?.resolution || null;
    for (const im of p.images || []) {
      const resStr = im.width ? `${im.width}x${im.height}` : null;
      if (im.badName || (domRes && resStr && resStr !== domRes)) {
        state.selectedPhotos.add(im.name);
      }
    }
    renderPhotoGallery();
    toast(`已一键勾选 ${state.selectedPhotos.size} 张异常照片`);
  });

  $('btnClearPhotoSelection').addEventListener('click', () => {
    state.selectedPhotos.clear();
    renderPhotoGallery();
  });

  $('btnBatchDeletePhotos').addEventListener('click', async () => {
    const name = state.activeScene;
    const files = Array.from(state.selectedPhotos);
    if (!name || files.length === 0) return;
    const ok = await appleConfirm({
      eyebrow: 'Batch Delete',
      title: `批量删除 ${files.length} 张照片？`,
      message: `确定从磁盘永久删除所选的 ${files.length} 张照片吗？\n删除后建议重新运行 COLMAP SfM 以同步相机位姿。`,
      okText: `删除 ${files.length} 张`,
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api(`/api/scenes/${encodeURIComponent(name)}/photos/batch-delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      });
      state.selectedPhotos.clear();
      toast(`已批量删除 ${res.deletedCount} 张照片`);
      await loadScenes(name);
    } catch (err) {
      toast(`批量删除失败: ${err.message}`, 'err');
    }
  });

  $('btnOpenImagesFolder').addEventListener('click', () => openExplorer(state.activeScene, 'images'));
  $('btnRefreshPhotos').addEventListener('click', () => state.activeScene && loadScenes(state.activeScene));
  $('btnGoTrainFromPhotos').addEventListener('click', () => switchTab('pipeline'));
  $('btnDownscalePhotos').addEventListener('click', async () => {
    const edge = Number($('selectDownscaleEdge').value);
    const ok = await appleConfirm({
      eyebrow: 'Batch Resize',
      title: `将长边统一缩放到 ${edge}px？`,
      message: `所有长边超过 ${edge}px 的照片将按高质量双三次插值缩放，原图会自动完整备份至 images_orig/，随时可一键恢复。`,
      okText: '开始缩放',
    });
    if (ok) runPhotoFix('downscale', { maxEdge: edge });
  });
  $('btnRestoreOriginals').addEventListener('click', async () => {
    const ok = await appleConfirm({
      eyebrow: 'Restore Originals',
      title: '从备份恢复原始照片？',
      message: '将使用 images_orig/ 中的原始高分辨率照片覆盖当前缩放图。',
      okText: '确认恢复',
    });
    if (ok) runPhotoFix('restoreOriginals');
  });

  document.querySelectorAll('.filter-chip').forEach((c) => {
    c.addEventListener('click', () => {
      state.photoFilter = c.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((x) => x.classList.toggle('active', x === c));
      syncGlider($('galleryFilterSwitch'));
      renderPhotoGallery();
    });
  });

  // Upload dropzone
  const dz = $('uploadDropzone');
  $('btnPickPhotos').addEventListener('click', () => $('photoFileInput').click());
  $('photoFileInput').addEventListener('change', (e) => {
    if (e.target.files?.length) uploadPhotoFiles(e.target.files);
    e.target.value = '';
  });
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', async (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    const dropped = await extractDroppedFiles(e.dataTransfer);
    if (dropped.length) uploadPhotoFiles(dropped);
  });

  // Tab 02: Pipeline
  document.querySelectorAll('#runModeSwitch .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.runMode = b.dataset.mode;
      updatePipelineModeUI();
    });
  });

  document.querySelectorAll('#brushPresets .preset-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#brushPresets .preset-chip').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      const p = btn.dataset.preset;
      if (p === 'smoke') {
        $('cfgTotalSteps').value = 2000;
        $('cfgExportEvery').value = 500;
        $('cfgEvalEvery').value = 500;
      } else if (p === 'small') {
        $('cfgTotalSteps').value = 10000;
        $('cfgExportEvery').value = 2000;
        $('cfgEvalEvery').value = 1000;
      } else if (p === 'standard') {
        $('cfgTotalSteps').value = 30000;
        $('cfgExportEvery').value = 5000;
        $('cfgEvalEvery').value = 1000;
      }
      syncRunTagSuggestion();
    });
  });

  ['cfgShDegree', 'cfgMaxResolution', 'cfgTotalSteps'].forEach((id) => {
    $(id).addEventListener('change', syncRunTagSuggestion);
  });
  $('cfgRunTag').addEventListener('input', () => {
    state.userEditedRunTag = true;
  });
  $('cfgOutputMode').addEventListener('change', () => {
    $('runLabelGroup').classList.toggle('hidden', $('cfgOutputMode').value === 'default');
  });

  $('btnStartJob').addEventListener('click', startPipelineJob);
  $('btnStopJob').addEventListener('click', stopPipelineJob);
  $('btnCancelQueue').addEventListener('click', stopPipelineJob);
  document.querySelectorAll('.suite-btn[data-suite]').forEach((btn) => {
    btn.addEventListener('click', () => startAblationSuite(btn.dataset.suite));
  });
  $('selectTelemetryRun').addEventListener('change', renderTelemetryAndCheckpoints);
  $('btnDeleteRun').addEventListener('click', async () => {
    const scene = state.activeScene;
    const runId = $('selectTelemetryRun').value;
    if (!scene || !runId || runId === 'default') return;
    const ok = await appleConfirm({
      eyebrow: 'Delete Ablation Run',
      title: `删除消融批次 "${runId}"？`,
      message: `将删除 output/${scene}/runs/${runId} 下的所有检查点 PLY 与评估图，释放硬盘空间。此操作无法撤销。`,
      okText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/scenes/${encodeURIComponent(scene)}/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
      toast(`已删除消融批次 "${runId}"`);
      await loadScenes(scene);
    } catch (err) {
      toast(`删除失败: ${err.message}`, 'err');
    }
  });
  $('btnColmapGuiFromPipe').addEventListener('click', () => state.activeScene && launchColmapGui(state.activeScene));
  $('btnOpenOutFolder').addEventListener('click', () => state.activeScene && openExplorer(state.activeScene, 'output'));

  const toggleLog = () => {
    state.logExpanded = !state.logExpanded;
    $('logDrawerCard').classList.toggle('expanded', state.logExpanded);
  };
  $('btnToggleLogDrawer').addEventListener('click', toggleLog);
  $('btnToggleLogBtn').addEventListener('click', toggleLog);
  $('btnClearLog').addEventListener('click', () => {
    $('jobLogBox').textContent = '';
    $('logLineCount').textContent = '0 行';
  });

  // Tab 03: Viewport Controls
  document.querySelectorAll('#vpModeSwitch .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const m = b.dataset.vpmode;
      syncVpModeButtons(m);
      if (state.viewport) state.viewport.setMode(m);
    });
  });
  $('vpOverlayCameras').addEventListener('change', (e) => state.viewport?.setOverlayCameras(e.target.checked));
  $('vpRunSelect').addEventListener('change', () => {
    const run = (state.outputsData || []).find((r) => r.id === $('vpRunSelect').value);
    const cks = run?.checkpoints || [];
    $('vpPlySelect').innerHTML = cks
      .map((c) => {
        const psnrNote = c.psnr !== undefined ? ` · ${c.psnr.toFixed(1)}dB` : '';
        return `<option value="${escapeHtml(c.fileName)}">${escapeHtml(c.fileName)} (${fmtNum(c.vertexCount)}${psnrNote})</option>`;
      })
      .join('');
    if (run?.bestEval) {
      const peak = cks.find((c) => c.step === run.bestEval.step);
      if (peak) $('vpPlySelect').value = peak.fileName;
      else if (cks.length > 0) $('vpPlySelect').value = cks[cks.length - 1].fileName;
    } else if (cks.length > 0) {
      $('vpPlySelect').value = cks[cks.length - 1].fileName;
    }
    loadSelectedPlyIntoViewport();
  });
  $('vpPlySelect').addEventListener('change', () => loadSelectedPlyIntoViewport());
  $('vpBudgetSelect').addEventListener('change', () => loadSelectedPlyIntoViewport());

  $('vpSplatScale').addEventListener('input', (e) => {
    $('vpSplatScaleVal').textContent = `${Number(e.target.value).toFixed(2)}×`;
    state.viewport?.setSplatScale(e.target.value);
  });
  $('vpPointSize').addEventListener('input', (e) => {
    $('vpPointSizeVal').textContent = Number(e.target.value).toFixed(1);
    state.viewport?.setPointSize(e.target.value);
  });
  document.querySelectorAll('.bg-dot').forEach((d) => {
    d.addEventListener('click', () => {
      document.querySelectorAll('.bg-dot').forEach((x) => x.classList.remove('active'));
      d.classList.add('active');
      state.viewport?.setBgHex(d.dataset.bg);
    });
  });
  $('vpTurntable').addEventListener('change', (e) => state.viewport?.setTurntable(e.target.checked));
  $('btnVpResetCam').addEventListener('click', () => {
    state.viewport?.resetCamera(true);
    pulseViewportReticle();
  });
  $('btnVpLaunchBrush').addEventListener('click', () => {
    const run = $('vpRunSelect').value;
    const file = $('vpPlySelect').value;
    if (!run || !file) return toast('当前没有可打开的 .ply 模型', 'err');
    launchBrushViewer(state.activeScene, run, file);
  });
  $('btnVpLaunchColmap').addEventListener('click', () => state.activeScene && launchColmapGui(state.activeScene));
  $('btnVpSnapshot').addEventListener('click', () => {
    if (!state.viewport) return;
    const url = state.viewport.captureSnapshotDataUrl();
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.activeScene || '3dgs'}_render.png`;
    a.click();
    toast('已导出 3D 视口截图');
  });
  $('btnVpRecordVideo').addEventListener('click', async () => {
    if (!state.viewport) return;
    const btn = $('btnVpRecordVideo');
    const lbl = $('vpRecordLabel');
    if (state.isRecordingVideo) {
      state.viewport.stopRecording();
      return;
    }
    state.isRecordingVideo = true;
    btn.classList.add('is-recording');
    lbl.textContent = 'REC 0.0s';
    toast('开始录制 8 秒 360° 环绕展示视频（60fps）...');
    try {
      const blob = await state.viewport.recordTurntableVideo({
        durationSec: 8,
        onProgress: (elSec, totalSec) => {
          lbl.textContent = `REC ${elSec.toFixed(1)}/${totalSec}s`;
        },
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.activeScene || '3dgs'}_showcase_360.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast(`360° 展示视频已导出（${fmtBytes(blob.size)}）`);
    } catch (err) {
      toast(`录屏失败: ${err.message}`, 'err');
    } finally {
      state.isRecordingVideo = false;
      btn.classList.remove('is-recording');
      lbl.textContent = '录 360° 视频';
    }
  });
  $('btnCloseCamCard').addEventListener('click', () => $('vpCameraCard').classList.add('hidden'));
  $('btnSnapToCamera').addEventListener('click', () => {
    if (state.selectedCameraFrustum && state.viewport) {
      state.viewport.snapToFrustum(state.selectedCameraFrustum);
      pulseViewportReticle();
    }
  });

  // Lightbox Quick Look Prev / Next
  $('btnLightboxPrev').addEventListener('click', () => openLightboxAt(state.lightboxIndex - 1));
  $('btnLightboxNext').addEventListener('click', () => openLightboxAt(state.lightboxIndex + 1));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('modalConfirm').classList.contains('hidden')) {
        settleConfirm(false);
        return;
      }
      document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => closeModal(m.id));
      return;
    }
    // Lightbox Quick Look arrow navigation
    if (!$('modalLightbox').classList.contains('hidden')) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); openLightboxAt(state.lightboxIndex - 1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); openLightboxAt(state.lightboxIndex + 1); return; }
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === '1') switchTab('photos');
    else if (e.key === '2') switchTab('pipeline');
    else if (e.key === '3') switchTab('viewport');
    else if (e.key === '4') switchTab('report');
    else if (state.activeTab === 'viewport' && (e.key === 'r' || e.key === 'R')) {
      state.viewport?.resetCamera(true);
      pulseViewportReticle();
    }
  });

  // Tab 04: Eval Slider & Report
  $('evalRunSelect').addEventListener('change', updateEvalStepOptions);
  $('evalStepSelect').addEventListener('change', updateEvalImageOptions);
  $('evalImgSelect').addEventListener('change', loadEvalSplitImages);

  const stage = $('evalSliderStage');
  let sliding = false;
  let splitPct = 50;
  const applySplitPct = (pctNum) => {
    splitPct = Math.max(2, Math.min(98, pctNum));
    const pct = splitPct.toFixed(2);
    $('evalImgRenderWrap').style.clipPath = `inset(0 0 0 ${pct}%)`;
    $('evalDividerLine').style.left = `${pct}%`;
    stage.setAttribute('aria-valuenow', String(Math.round(splitPct)));
  };
  const setSplitPos = (clientX) => {
    const rect = stage.getBoundingClientRect();
    applySplitPct(((clientX - rect.left) / Math.max(1, rect.width)) * 100);
  };
  stage.addEventListener('mousedown', (e) => {
    sliding = true;
    stage.classList.add('is-dragging');
    setSplitPos(e.clientX);
  });
  stage.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); applySplitPct(splitPct - 5); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); applySplitPct(splitPct + 5); }
  });
  window.addEventListener('mousemove', (e) => {
    if (sliding) setSplitPos(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    sliding = false;
    stage.classList.remove('is-dragging');
  });

  $('btnCopyMarkdown').addEventListener('click', async () => {
    if (!state.reportData?.markdown) return;
    await navigator.clipboard.writeText(state.reportData.markdown);
    const btn = $('btnCopyMarkdown');
    const prev = btn.textContent;
    btn.classList.add('copied-state');
    btn.textContent = '已复制 ✓';
    setTimeout(() => {
      btn.classList.remove('copied-state');
      btn.textContent = prev;
    }, 1800);
    toast('Markdown 报告素材已复制到剪贴板');
  });
  $('btnDownloadMd').addEventListener('click', () => {
    if (!state.reportData?.markdown) return;
    downloadTextFile(`${state.activeScene}_3dgs_report.md`, state.reportData.markdown, 'text/markdown;charset=utf-8');
  });
  $('btnExportMultiSvg').addEventListener('click', () => {
    const svgEl = $('multiPsnrSvg');
    if (!svgEl) return;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${svgEl.outerHTML}`;
    downloadTextFile(`${state.activeScene || '3dgs'}_psnr_comparison.svg`, xml, 'image/svg+xml;charset=utf-8');
    toast('已导出高清矢量对比图 (.svg)');
  });
  $('btnExportHtmlReport').addEventListener('click', () => {
    if (!state.reportData?.markdown) return;
    const richHtml = renderMarkdownToRichHtml(state.reportData.markdown);
    const svgEl = $('multiPsnrSvg');
    const chartMarkup = svgEl ? svgEl.outerHTML : '';
    const htmlDoc = buildStandalonePrintableHtml(state.activeScene || '3dgs', richHtml, chartMarkup);
    downloadTextFile(`${state.activeScene || '3dgs'}_report.html`, htmlDoc, 'text/html;charset=utf-8');
    toast('已导出排版报告 (.html)，用浏览器双击打开即可阅读或打印成 PDF');
  });
  document.querySelectorAll('#reportModeSwitch .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.rmode;
      document.querySelectorAll('#reportModeSwitch .filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
      syncGlider($('reportModeSwitch'));
      $('reportRichPreview').classList.toggle('hidden', mode !== 'rich');
      $('reportMarkdownPreview').classList.toggle('hidden', mode !== 'raw');
    });
  });
  $('btnDownloadCsv').addEventListener('click', () => {
    if (!state.reportData?.csv) return;
    const csvWithBom = state.reportData.csv.startsWith('\uFEFF') ? state.reportData.csv : '\uFEFF' + state.reportData.csv;
    downloadTextFile(`${state.activeScene}_ablation.csv`, csvWithBom, 'text/csv;charset=utf-8');
    toast('已导出 Excel 无乱码 CSV (UTF-8 BOM)');
  });
}

function syncTopbarScrollState() {
  const topbar = document.querySelector('.topbar');
  if (!topbar) return;
  const activePanel = document.querySelector('.main-stage > .view-panel.active');
  const scroller = activePanel?.querySelector('.panel-scroll, .pipeline-telemetry-col');
  topbar.classList.toggle('scrolled', Boolean(scroller && scroller.scrollTop > 10));
}

function bindAmbientCraft() {
  // Pointer-tracking brushed titanium specular sheen on hero/KPI cards
  document.querySelectorAll('.specular-surface').forEach((el) => {
    el.addEventListener('mousemove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
      el.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
    });
  });

  // Sticky frosted topbar subtle elevation on scroll
  document.querySelectorAll('.panel-scroll, .pipeline-telemetry-col').forEach((sc) => {
    sc.addEventListener('scroll', syncTopbarScrollState, { passive: true });
  });
}

async function init() {
  let savedTheme = 'light';
  try {
    const stored = localStorage.getItem('splatforge_theme');
    if (stored === 'dark' || stored === 'light') savedTheme = stored;
  } catch {
    // ignore
  }
  applyTheme(savedTheme, true);

  bindEvents();
  bindAmbientCraft();
  window.addEventListener('resize', () => requestAnimationFrame(syncAllGliders));
  updatePipelineModeUI();
  requestAnimationFrame(syncAllGliders);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => requestAnimationFrame(syncAllGliders));
  }

  connectSSE();
  await pollHealth();
  setInterval(pollHealth, 8000);
  await loadScenes();
  requestAnimationFrame(syncAllGliders);
}

init();
