<p align="center">
  <strong>English</strong> · <a href="./README.md">简体中文</a>
</p>

# SplatForge · 3DGS Studio

> **A zero-dependency, CUDA-free local desktop studio for 3D Gaussian Splatting**
>
> Powered by **COLMAP** + **Brush (`wgpu` / Vulkan)** + a custom zero-dependency **WebGL2 3DGS renderer**, crafted with an Apple-inspired Light Gallery & Pro Dark interface. Runs natively on **AMD Radeon**, **NVIDIA GeForce**, and **Intel Arc** GPUs without Python virtual environments or CUDA compilation headaches.

![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20npm%20packages-0071e3?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-34c759?style=flat-square)
![Viewport](https://img.shields.io/badge/Viewport-WebGL2%203DGS-1d1d1f?style=flat-square)
![GPU](https://img.shields.io/badge/GPU-AMD%20%7C%20NVIDIA%20%7C%20Intel%20(Vulkan)-ff6b35?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-6e6e73?style=flat-square)

---

## Interface Showcase

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/01-photos.png" alt="01 Dataset & Preflight" width="100%" />
      <p align="center"><sub><strong>01 · Dataset &amp; Preflight</strong> — Smart EXIF/resolution checks, 320px WIC gallery cache &amp; Quick Look lightbox</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/02-pipeline.png" alt="02 Training Console & Ablation Queue" width="100%" />
      <p align="center"><sub><strong>02 · Training Console</strong> — Live SSE telemetry, one-click ablation queues &amp; real-time PSNR/Splat curves</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/03-viewport.png" alt="03 Interactive WebGL2 3D Viewport" width="100%" />
      <p align="center"><sub><strong>03 · Interactive 3D Viewport</strong> — Zero-dep WebGL2 Gaussian renderer (174 FPS), frustums &amp; 360° video recorder</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/04-report.png" alt="04 Evaluation & Multi-Run Comparison" width="100%" />
      <p align="center"><sub><strong>04 · Evaluation &amp; Comparison</strong> — Ground Truth vs. Render split-slider &amp; 7-run overlaid PSNR chart</sub></p>
    </td>
  </tr>
</table>

<details>
  <summary>Expand: Ablation Comparison Matrix &amp; Apple Rich Report Reader</summary>
  <br />
  <img src="./docs/screenshots/05-ablation-reader.png" alt="Ablation Matrix and Rich Report Reader" width="100%" />
</details>

---

## Why SplatForge?

Most mainstream 3D Gaussian Splatting tools (INRIA `gaussian-splatting`, `gsplat`, `nerfstudio`, Postshot) strictly require **NVIDIA CUDA**, making local training painful or impossible on AMD GPUs and clean Windows machines.

**SplatForge 3DGS Studio** combines **Node.js built-in modules (0 third-party npm packages)** + **Microsoft Edge standalone app mode** + **COLMAP** + **Brush (`wgpu`/Vulkan)** into a cohesive, visual end-to-end workstation — from photo preflight diagnostics to batched ablation studies, interactive 3D rendering, 360° video capture, and paper-ready report generation.

---

## Key Features (4-Tab Studio Workflow)

### 01 · Dataset & Preflight
- **Drag-and-drop photos or entire folders**: Automatically flattens uploads into `data/<scene>/images/` and warms a fast 320px Windows WIC thumbnail cache for silky scrolling over 100+ high-res photos.
- **Zero-decode preflight diagnostics**: Instantly parses JPEG/PNG headers for resolution consistency and **EXIF Orientation**, flagging nested folders, non-ASCII/space filenames, HEIC images, and **stale COLMAP poses** whenever photos change after SfM.
- **One-click fixes & lifecycle controls**: Flatten folders, sanitize filenames, batch bicubic downscale (with automatic original backup to `images_orig/` and one-click restore), batch-select outlier photos for deletion, live disk-usage badge, and a macOS Quick Look lightbox (`←`/`→` keyboard browsing).

### 02 · Training Console & One-Click Ablation Queue
- **Three pipeline modes**: Full end-to-end (`COLMAP + Brush`), `COLMAP only`, or `Brush only`.
- **Memory-safe defaults**: Caps COLMAP to 4 CPU threads by default (preventing OOM on 16 GB RAM systems) with automatic exhaustive vs. sequential+loop-closure matching.
- **One-click sequential ablation queues**: Built-in preset suites for **SH Degree (`0/1/2/3`)**, **Resolution (`480/960/1920`)**, and **Max Splats (`1M/3M/10M`)**, isolating each run under `output/<scene>/runs/<tag>/` with full `run_meta.json` telemetry and `eval_*` renders.
- **Live SSE telemetry**: Real-time Eval PSNR & Splat growth SVG charts, smooth log drawer, and isolated ablation run deletion.

### 03 · Built-in WebGL2 3D Viewport
- **Zero-dependency WebGL2 3DGS renderer**: EWA 2D covariance projection + $O(N)$ 16-bit counting depth sort + 256-bin opacity/scale **importance sampling** for fast large-PLY previewing.
- **Smooth damped inertial orbit camera**: Switch seamlessly between `3D Gaussian Splats`, `Point Centers`, and `COLMAP Sparse Cloud + Camera Frustums` (click any frustum to preview its source photo and fly into its camera pose).
- **One-click 60fps 360° showcase video recorder**: Records a smooth 8-second orbital showcase video (`.webm`) directly from the WebGL2 canvas via `captureStream` + `MediaRecorder`.
- **Native tool launchers**: Launch the local **Brush Vulkan viewer** (full SH-3 view-dependent speculars) or **COLMAP GUI** directly with automatic Win32 foreground window activation.

### 04 · Evaluation, Multi-Run Charts & Report Studio
- **Ground Truth vs. Render split-slider**: Compare real photographs against Brush eval renders pixel-by-pixel using mouse drag or `←`/`→` keys.
- **Multi-run overlaid PSNR comparison chart**: Automatically overlays multiple ablation runs onto one interactive SVG chart with toggleable legend pills and **one-click SVG export**.
- **Apple-style rich report reader & zero-install exports**: Read formatted reports with tables and equations directly inside the Studio, export a **standalone printable HTML / PDF report**, export **Markdown**, or export **UTF-8 BOM CSV** (zero Chinese garbling in Excel/WPS).
- **Light Gallery & Pro Dark themes**: Built strictly on [studio/DESIGN.md](studio/DESIGN.md) with a one-click topbar appearance toggle.

---

## Quick Start

### 1. Prerequisites
- **OS**: Windows 10 / 11 (64-bit, with Microsoft Edge)
- **Node.js**: `v20.0.0+` (v22 / v24 recommended — **no `npm install` needed**)
- **GPU**: Any **Vulkan**-capable GPU (AMD Radeon, NVIDIA GeForce, or Intel Arc)

### 2. Place COLMAP & Brush Binaries
Pre-compiled binaries are excluded from this repository due to size. Download and extract them into `tools/`:

1. **COLMAP (CPU / `nocuda` build)** from [colmap/colmap Releases](https://github.com/colmap/colmap/releases) → extract to `tools/colmap/`:
   ```text
   tools/colmap/bin/colmap.exe
   tools/colmap/plugins/
   ```
2. **Brush (`wgpu` / Vulkan 3DGS engine)** from [ArthurBrussee/brush Releases](https://github.com/ArthurBrussee/brush/releases) → extract to `tools/brush/`:
   ```text
   tools/brush/brush_app.exe
   ```

### 3. Launch Studio
- **Easiest**: Double-click **`启动工作台.bat`** in the project root (starts `127.0.0.1:3847` and opens a standalone Edge desktop window).
- **CLI**:
  ```bash
  npm run studio
  # Or start the server only and open http://127.0.0.1:3847
  npm start
  ```

---

## Measured 3-Dimension Ablation Benchmark (AMD Radeon RX 9070 · Vulkan)

Scene: `relief_small` (31 views, COLMAP 31/31 = 100% registered, 0.572 px reprojection error; fixed 10,000 steps, `seed=42`, `eval-split-every=8`). Full report & CSV available in [docs/benchmarks/relief_small_ablation_report.md](docs/benchmarks/relief_small_ablation_report.md) and [relief_small_ablation.csv](docs/benchmarks/relief_small_ablation.csv).

| Dimension | Run ID | Key Setting | Peak PSNR ↑ | Peak SSIM ↑ | Peak Step | Final Splats | PLY Size ↓ | Time ↓ |
|---|---|---|---|---|---|---|---|---|
| **Baseline** | `sh3_res1920_10k` | `SH=3, 1920px, uncapped` | 26.06 dB | 0.7793 | 10,000 | 249,816 | 56.2 MB | 246.9 s |
| **SH Degree** | `ablation_sh0_10k` | `SH=0` (diffuse only) | **26.22 dB** | 0.7800 | 9,000 | 242,974 | **13.0 MB** | 219.9 s |
| **SH Degree** | `ablation_sh1_10k` | `SH=1` | 25.93 dB | 0.7813 | 6,000 | 239,862 | 21.0 MB | 215.9 s |
| **SH Degree** | `ablation_sh2_10k` | `SH=2` | 26.05 dB | **0.7815** | 10,000 | 239,681 | 34.7 MB | 243.3 s |
| **Resolution** | `ablation_res480_10k` | `480 px` | 28.43 dB* | 0.8384* | 10,000 | 153,792 | 34.6 MB | **68.4 s** |
| **Resolution** | `ablation_res960_10k` | `960 px` | 27.20 dB* | 0.8173* | 10,000 | 204,741 | 46.1 MB | 129.0 s |
| **Splat Cap** | `ablation_splats100k_10k` | `MaxSplats=100K` | **26.22 dB** | **0.7809** | 6,000 | **100,000** | **22.5 MB** | 223.6 s |

> **Key Takeaways**:
> 1. **SH Degree**: On matte/diffuse sparse-view objects, `SH=0` shrinks the PLY file by **76.9%** (`13.0 MB` vs `56.2 MB`) while slightly outperforming `SH=3` on held-out eval PSNR by avoiding view-dependent overfitting.
> 2. **Resolution**: `*` indicates that `--max-resolution` also downsamples the eval ground truth, smoothing high-frequency details and inflating raw PSNR. Cross-resolution quality should always be judged visually via Tab 04's Eval split-slider alongside the **3.6×** training speedup.
> 3. **Splat Budget**: Capping at `100K` splats compresses the model by **60%** while acting as an effective regularizer on sparse views (+0.16 dB PSNR, +0.0016 SSIM, converging by 6K steps).

---

## Project Structure

```text
.
├── 启动工作台.bat              # One-click desktop launcher (Node + Edge App Mode)
├── package.json                # Zero-dependency Node.js ESM manifest
├── LICENSE                     # MIT License
├── README.md / README_EN.md    # Chinese & English documentation
├── docs/
│   ├── benchmarks/             # Real RX 9070 ablation reports & CSV tables
│   └── screenshots/            # UI showcase screenshots directory
├── scripts/                    # Standalone Windows .bat / .ps1 pipeline helpers
├── studio/
│   ├── DESIGN.md               # Apple Web Standard v2.0 design specification
│   ├── launch.mjs              # Background daemon & Edge window launcher
│   ├── server.mjs              # Zero-dep HTTP + SSE telemetry, queue & REST server
│   ├── lib/
│   │   ├── colmapParser.mjs    # Native binary parser for cameras/images/points3D.bin
│   │   ├── plyParser.mjs       # Fast PLY inspector, covariance packer & importance sampler
│   │   ├── photoTools.mjs      # Header-only dimensions/EXIF scan, stale-pose check & resize
│   │   ├── thumbCache.mjs      # Batched 320px WIC thumbnail cache
│   │   ├── reportGenerator.mjs # Markdown + UTF-8 BOM CSV generator
│   │   └── bringToFront.ps1    # Win32 foreground activation helper
│   └── public/
│       ├── index.html          # 4-tab Studio application shell
│       ├── styles.css          # Light Gallery + Pro Dark themes & spring physics
│       ├── app.js              # State, SSE, ablation queues, charts & rich reader
│       └── viewport3d.js       # WebGL2 3DGS renderer, damped orbit camera & 360° recorder
├── data/                       # Local scene photos & COLMAP sparse poses (gitignored)
├── output/                     # Trained .ply checkpoints & eval images (gitignored)
└── tools/                      # External COLMAP & Brush binaries (gitignored)
```

---

## Photography Field Guide (80% of Reconstruction Quality)

- **Newspaper / textured mat trick**: Placing smooth/glossy objects (white ceramics, plastics) on a spread newspaper dramatically boosts static SIFT features.
- **Two full orbits**: 30–40 eye-level photos + 30–40 elevated (20–30°) photos with ≥70% overlap; **stop → shoot → step** (never burst-shoot while walking).
- **Lock camera settings**: Disable auto-exposure, auto white balance, HDR, night mode, and keep a single focal length throughout.
- **Avoid**: Flickering RGB lights/monitors, mirrors/glass, moving subjects, and blank untextured walls.
- **Weak-texture tip**: Keep full high-res photos for COLMAP SIFT extraction, and use Brush's `--max-resolution` to accelerate training.

---

## Acknowledgements & License

- [3D Gaussian Splatting for Real-Time Radiance Field Rendering](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) (Kerbl et al., SIGGRAPH 2023)
- [COLMAP](https://github.com/colmap/colmap) — Structure-from-Motion & Multi-View Stereo
- [Brush](https://github.com/ArthurBrussee/brush) — Cross-platform 3DGS engine built with Rust & wgpu

Released under the [MIT License](LICENSE).
