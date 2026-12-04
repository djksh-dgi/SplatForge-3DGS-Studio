<p align="center">
  <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
</p>

# SplatForge · 3DGS Studio

> **零依赖、无需 NVIDIA CUDA 的本地 3D Gaussian Splatting（三维高斯泼溅）全流程可视化桌面工作台**
>
> A zero-dependency, Apple-aesthetic local desktop studio for **3D Gaussian Splatting** powered by **COLMAP** + **Brush (`wgpu` / Vulkan)** — built to run natively on **AMD Radeon**, **NVIDIA**, and **Intel** GPUs without CUDA compilation headaches.

![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20npm%20packages-0071e3?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-34c759?style=flat-square)
![WebGL2](https://img.shields.io/badge/Viewport-WebGL2%203DGS-1d1d1f?style=flat-square)
![GPU](https://img.shields.io/badge/GPU-AMD%20%7C%20NVIDIA%20%7C%20Intel%20(Vulkan)-ff6b35?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-6e6e73?style=flat-square)

---

## 界面预览（Interface Showcase）

<table>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/01-photos.png" alt="01 照片与体检" width="100%" />
      <p align="center"><sub><strong>01 · 照片与体检</strong> — EXIF/分辨率智能体检、320px WIC 极速图库与 Quick Look 灯箱</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/02-pipeline.png" alt="02 训练控制台与消融队列" width="100%" />
      <p align="center"><sub><strong>02 · 训练控制台</strong> — SSE 实时遥测、一键消融队列与 PSNR/Splat 动态曲线</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./docs/screenshots/03-viewport.png" alt="03 实时 WebGL2 3D 视口" width="100%" />
      <p align="center"><sub><strong>03 · 3D 视口预览</strong> — 原生 WebGL2 高斯渲染（174 FPS）、相机视锥体与 360° 录屏</sub></p>
    </td>
    <td width="50%">
      <img src="./docs/screenshots/04-report.png" alt="04 评估对比与多曲线图表" width="100%" />
      <p align="center"><sub><strong>04 · 评估与对比</strong> — Eval 原图/渲染卷帘画廊与 7 组消融实验 PSNR 叠加曲线</sub></p>
    </td>
  </tr>
</table>

<details>
  <summary>展开查看：消融实验对照矩阵 &amp; Apple 排版课程报告阅读视图</summary>
  <br />
  <img src="./docs/screenshots/05-ablation-reader.png" alt="消融对照矩阵与排版阅读视图" width="100%" />
</details>

---

## 为什么做这个项目？（Why SplatForge）

主流 3DGS 生态（INRIA `gaussian-splatting`、`gsplat`、`nerfstudio`、Postshot 等）几乎都强依赖 **NVIDIA CUDA**，在 AMD 显卡或无 Python/CUDA 环境的 Windows 电脑上难以部署。

**SplatForge 3DGS Studio** 基于 **Node.js 原生标准库（0 第三方 npm 依赖） + Microsoft Edge 独立桌面窗口 + COLMAP + Brush（Rust / wgpu / Vulkan）**，将「照片体检 → SfM 位姿求解 → 高斯训练与消融实验 → 实时 3D 渲染录屏 → 论文级评估与报告导出」整合进一套 Apple 审美的本地可视化工作台，同时保留全部 `.bat` 命令行脚本。

---

## 核心功能一览（4 大工作台模块）

### 01 · 照片与体检（Dataset & Preflight）
- **拖拽导入照片 / 整个文件夹**：自动平铺写入 `data/<scene>/images/`，后台批量生成 320px WIC 缩略图缓存，百张原图流畅滚动零卡顿。
- **重建前智能体检**：零解码秒扫 JPEG/PNG 分辨率与 **EXIF 拍摄方向（Orientation）**，自动检测嵌套目录、中文/空格文件名、HEIC、混合分辨率，以及 **COLMAP 位姿过期预警**。
- **一键修复与生命周期管理**：一键扁平化、规范英文命名、批量双三次缩放（自动备份原图至 `images_orig/` 可随时恢复）、一键勾选全部异常图批量删除、实时硬盘占用显示，以及 macOS Quick Look 风格大图灯箱（`←`/`→` 键盘翻页）。

### 02 · 训练控制台与一键消融队列（Pipeline & Ablation Queue）
- **三种模式无缝切换**：一条龙重建（COLMAP + Brush）、仅 COLMAP、仅 Brush。
- **内存安全护栏**：默认锁定 COLMAP 4 线程（防 16GB 内存机器 SIFT 爆内存），支持穷举匹配 / 顺序+回环匹配自动切换。
- **一键批量消融实验队列**：内置 **SH 球谐阶数（0/1/2/3）**、**训练分辨率（480/960/1920）**、**高斯上限（1M/3M/10M）** 预设队列，自动顺序执行、隔离存档至 `output/<scene>/runs/<tag>/`，并自动落盘 `run_meta.json` 与 `eval_*` 渲染对比图。
- **SSE 实时遥测**：实时绘制 Eval PSNR 与高斯点增长 SVG 曲线，支持查看/清空底层进程日志与一键删除废弃消融批次。

### 03 · 实时 WebGL2 3D 视口预览（Interactive 3D Viewport）
- **零依赖原生 WebGL2 3D 高斯渲染器**：EWA 2D 协方差投影 + $O(N)$ 16-bit 计数深度排序 + 256 桶不透明度/尺度**重要性采样**。
- **3 种渲染模式 + 阻尼惯性相机**：支持「3D 高斯 Splat / 点中心模式 / COLMAP 稀疏点云与可点击相机视锥体」，点击任意相机视锥体即可预览该机位原图并一键飞入视角。
- **一键录制 360° 环绕演示视频**：基于原生 `Canvas captureStream` + `MediaRecorder`，一键 60fps 平滑旋转 360° 并导出 `.webm` 展示视频；同时支持一键拉起本地 **Brush 原生 Vulkan 查看器**（查看完整 SH-3 视角高光）或 **COLMAP GUI** 并自动置顶窗口。

### 04 · 评估对比与课程/论文报告台（Evaluation & Monograph）
- **Ground Truth vs Brush Eval 卷帘对比**：鼠标拖拽或键盘 `←`/`→` 逐像素对比真实拍摄与高斯渲染锐度。
- **多实验 PSNR 曲线同图叠加对比**：同一场景多组消融曲线自动同图叠加，支持点击图例开关曲线与**一键导出高清矢量 SVG**。
- **Apple 排版阅读视图 + 零依赖导出**：内置富文本排版阅读器，支持一键导出 **独立可打印 HTML / PDF 报告**、**Markdown 报告**，以及带 **UTF-8 BOM（Excel / WPS 双击零乱码）** 的消融矩阵 CSV。
- **浅色画廊 / 暗夜 Pro 双主题**：严格遵循 [studio/DESIGN.md](studio/DESIGN.md) Apple Web Standard 规范，支持顶栏一键切换外观。

---

## 快速开始（Quick Start）

### 1. 环境准备
- **操作系统**：Windows 10 / 11（64-bit，内置 Microsoft Edge）
- **Node.js**：`v20.0.0` 及以上（推荐 v22 / v24，**无需运行 `npm install`**）
- **GPU**：任意支持 **Vulkan** 的显卡（AMD Radeon / NVIDIA GeForce / Intel Arc）

### 2. 下载并放置两个外部引擎（因体积较大未包含在仓库内）

在项目根目录创建 `tools/`，按如下目录结构放入官方预编译 Release：

1. **COLMAP（CPU / nocuda 版）**：从 [colmap/colmap Releases](https://github.com/colmap/colmap/releases) 下载 Windows `nocuda` 压缩包，解压到 `tools/colmap/`，确保存在：
   ```text
   tools/colmap/bin/colmap.exe
   tools/colmap/plugins/
   ```
2. **Brush（wgpu / Vulkan 3DGS 引擎）**：从 [ArthurBrussee/brush Releases](https://github.com/ArthurBrussee/brush/releases) 下载 Windows Release，解压到 `tools/brush/`，确保存在：
   ```text
   tools/brush/brush_app.exe
   ```

### 3. 启动工作台

- **最简方式**：直接双击根目录的 **`启动工作台.bat`**（自动启动本地服务 `127.0.0.1:3847` 并以独立桌面窗口打开 Edge）。
- **命令行方式**：
  ```bash
  npm run studio
  # 或仅启动后台服务，随后浏览器访问 http://127.0.0.1:3847
  npm start
  ```

---

## 实测三维度消融基准（AMD Radeon RX 9070 · Vulkan）

测试场景：`relief_small`（31 张多视角图像，COLMAP 31/31 = 100% 注册，重投影误差 0.572 px；统一 10,000 步，`seed=42`，`eval-split-every=8`）。完整数据见 [docs/benchmarks/relief_small_ablation_report.md](docs/benchmarks/relief_small_ablation_report.md) 与 [relief_small_ablation.csv](docs/benchmarks/relief_small_ablation.csv)。

| 消融维度 | 实验批次 | 关键参数 | 峰值 PSNR ↑ | 峰值 SSIM ↑ | 峰值步数 | 最终高斯数 | PLY 体积 ↓ | 训练耗时 ↓ |
|---|---|---|---|---|---|---|---|---|
| **共享基线** | `sh3_res1920_10k` | `SH=3, 1920px, 无上限` | 26.06 dB | 0.7793 | 10,000 | 249,816 | 56.2 MB | 246.9 s |
| **SH 阶数** | `ablation_sh0_10k` | `SH=0`（纯漫反射） | **26.22 dB** | 0.7800 | 9,000 | 242,974 | **13.0 MB** | 219.9 s |
| **SH 阶数** | `ablation_sh1_10k` | `SH=1` | 25.93 dB | 0.7813 | 6,000 | 239,862 | 21.0 MB | 215.9 s |
| **SH 阶数** | `ablation_sh2_10k` | `SH=2` | 26.05 dB | **0.7815** | 10,000 | 239,681 | 34.7 MB | 243.3 s |
| **分辨率** | `ablation_res480_10k` | `480 px` | 28.43 dB* | 0.8384* | 10,000 | 153,792 | 34.6 MB | **68.4 s** |
| **分辨率** | `ablation_res960_10k` | `960 px` | 27.20 dB* | 0.8173* | 10,000 | 204,741 | 46.1 MB | 129.0 s |
| **点数上限** | `ablation_splats100k_10k` | `MaxSplats=100K` | **26.22 dB** | **0.7809** | 6,000 | **100,000** | **22.5 MB** | 223.6 s |

> **关键发现**：
> 1. **SH 阶数**：在漫反射为主的稀疏视角物体上，`SH=0` 比 `SH=3` 缩小 **76.9% 体积（13 MB vs 56.2 MB）** 且验证集泛化略优；高阶 SH 的收益主要体现在密集多视角的高光/金属表面。
> 2. **分辨率**：`*` 标注表示 `--max-resolution` 会同步下采样评估真值，低清 PSNR 数值偏高不能跨分辨率直接对比，须结合工作台 Tab 04 的 Eval 卷帘视觉锐度评估。
> 3. **点数上限**：强压至 100K 高斯后模型压缩 **60%**，同时抑制了稀疏视角冗余微粒过拟合，PSNR/SSIM 双双小幅提升。

---

## 目录结构（Project Structure）

```text
.
├── 启动工作台.bat              # 一键双击启动 SplatForge Studio（独立桌面窗口）
├── 新建场景.bat / 检查照片.bat / 跑重建.bat / 看位姿.bat / 看结果.bat  # 轻量 CLI 快捷入口
├── package.json                # 零依赖 Node.js ESM 清单
├── LICENSE                     # MIT 开源协议
├── docs/
│   └── benchmarks/             # RX 9070 实测三维度消融报告与 CSV 数据
├── scripts/                    # 批处理与 PowerShell 工具脚本
├── studio/
│   ├── DESIGN.md               # Apple Web Standard v2.0 设计规范
│   ├── launch.mjs              # 后台服务守护 + Edge App 窗口启动器
│   ├── server.mjs              # 零依赖 HTTP + SSE 遥测、队列编排与 REST API
│   ├── lib/
│   │   ├── colmapParser.mjs    # COLMAP 二进制 cameras/images/points3D 解析
│   │   ├── plyParser.mjs       # 3DGS PLY 快速解析 + 协方差计算 + 重要性采样
│   │   ├── photoTools.mjs      # 分辨率/EXIF 方向扫描、位姿过期检测与批量缩放
│   │   ├── thumbCache.mjs      # 320px WIC 批量缩略图缓存
│   │   ├── reportGenerator.mjs # Markdown + UTF-8 BOM CSV 报告生成
│   │   └── bringToFront.ps1    # Win32 原生窗口置顶辅助脚本
│   └── public/
│       ├── index.html          # 四模块工作台壳体
│       ├── styles.css          # 浅色画廊 + 暗夜 Pro 双主题与物理动画
│       ├── app.js              # 状态管理、SSE 遥测、消融队列、多曲线图表与富文本阅读
│       └── viewport3d.js       # 原生 WebGL2 高斯渲染器、惯性相机与 360° 录屏
├── data/                       # 本地场景照片与 COLMAP sparse 位姿（.gitignore 已忽略）
├── output/                     # 训练输出 .ply 与 eval 对比图（.gitignore 已忽略）
└── tools/                      # COLMAP 与 Brush 预编译程序目录（.gitignore 已忽略）
```

---

## 拍摄规范速查（决定 80% 重建成败）

- **铺一张报纸/杂志当背景**：解决纯色光滑物体（白杯子、光滑塑料）缺少特征点的最高性价比方案。
- **绕物体两圈**：平视 30–40 张 + 俯视 20–30° 30–40 张，相邻重叠 ≥70%，**站定 → 按快门 → 挪半步**。
- **手机锁定**：关闭自动曝光、自动白平衡、HDR、夜景模式，全程同一镜头焦段。
- **绝对避坑**：关掉 RGB 灯效与变化的显示器画面；避开大面积镜面、玻璃与动态物体。
- **弱纹理场景提示**：COLMAP 阶段尽量保留高分辨率原图提取 SIFT，只在 Brush 阶段通过 `--max-resolution` 控制训练分辨率。

---

## 致谢与协议（Acknowledgements & License）

- [3D Gaussian Splatting for Real-Time Radiance Field Rendering](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) (Kerbl et al., SIGGRAPH 2023)
- [COLMAP](https://github.com/colmap/colmap) — Structure-from-Motion & Multi-View Stereo
- [Brush](https://github.com/ArthurBrussee/brush) — Cross-platform 3DGS training engine powered by Rust & wgpu

本项目采用 [MIT License](LICENSE) 开源。
