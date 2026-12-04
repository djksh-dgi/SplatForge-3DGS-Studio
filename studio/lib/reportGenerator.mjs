import os from 'node:os';

export function buildSceneReport({ sceneName, photoSummary, sparseSummary, runs }) {
  const cpuModel = (os.cpus()[0]?.model || 'CPU').trim();
  const ramGb = (os.totalmem() / 1024 ** 3).toFixed(1);
  const detectedGpu = (runs || []).find((r) => r.adapter)?.adapter || 'Vulkan / wgpu GPU';
  const lines = [];
  lines.push(`# 3D Gaussian Splatting 实验记录与报告素材 — ${sceneName}`);
  lines.push('');
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN')}`);
  lines.push(`> 本地硬件环境：${detectedGpu} · ${cpuModel} · ${ramGb}GB RAM · COLMAP (CPU) + Brush (wgpu/Vulkan)`);
  lines.push('');

  lines.push('## 1. 数据集与 COLMAP SfM 位姿质量');
  lines.push('');
  const totalPhotos = photoSummary?.usableCount ?? 0;
  if (sparseSummary) {
    const regPct = totalPhotos > 0 ? ((sparseSummary.registeredImages / totalPhotos) * 100).toFixed(1) : 'N/A';
    lines.push('| 指标 | 实测值 | 说明 |');
    lines.push('|---|---|---|');
    lines.push(`| 输入照片数 | ${totalPhotos} 张 | 位于 \`data/${sceneName}/images/\` |`);
    lines.push(`| 注册相机数 | ${sparseSummary.registeredImages} / ${totalPhotos} (${regPct}%) | >90% 优秀，60–90% 可用，<50% 建议重拍 |`);
    lines.push(`| 稀疏三维点数 | ${sparseSummary.points3D.toLocaleString()} | SfM 初始高斯点云锚点 |`);
    lines.push(`| 总观测数 / 平均轨迹长度 | ${sparseSummary.observations.toLocaleString()} / ${sparseSummary.meanTrackLength.toFixed(2)} | 单点被多视角共视次数 |`);
    lines.push(`| 平均重投影误差 | ${sparseSummary.meanReprojectionError.toFixed(3)} px | 越低说明相机位姿标定越准 |`);
  } else {
    lines.push(`- 当前尚未生成 \`sparse/0\` 相机位姿（共 ${totalPhotos} 张照片）。`);
  }
  lines.push('');

  lines.push('## 2. Brush 训练与消融实验结果');
  lines.push('');
  if (runs && runs.length > 0) {
    lines.push('| 运行批次 | 总步数 | SH 阶数 | 最大分辨率 | 最高斯上限 | 最佳 PSNR (dB) | 最佳 SSIM | 峰值步数 | 最终点数 | 耗时 |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const r of runs) {
      const cfg = r.config || null;
      const bestEval = r.bestEval;
      const lastCkpt = r.checkpoints && r.checkpoints.length ? r.checkpoints[r.checkpoints.length - 1] : null;
      const stepsStr = cfg?.totalSteps ?? (lastCkpt?.step ?? '-');
      const shStr = cfg?.shDegree ?? (lastCkpt?.shDegree ?? '-');
      const resStr = cfg?.maxResolution ? `${cfg.maxResolution} px` : '-';
      const splatsCapStr = cfg?.maxSplats ? `${(cfg.maxSplats / 1e6).toFixed(1)}M` : '-';
      lines.push(
        `| ${r.label || r.id} | ${stepsStr} | ${shStr} | ${resStr} | ${splatsCapStr} | ${bestEval ? bestEval.psnr.toFixed(2) : '-'} | ${bestEval ? bestEval.ssim.toFixed(3) : '-'} | ${bestEval ? bestEval.step : '-'} | ${lastCkpt ? lastCkpt.vertexCount.toLocaleString() : '-'} | ${r.durationSec ? r.durationSec.toFixed(1) + 's' : '-'} |`
      );
    }
    lines.push('');

    for (const r of runs) {
      if (r.evalHistory && r.evalHistory.length > 0) {
        lines.push(`### 检查点评估曲线：${r.label || r.id}`);
        lines.push('');
        lines.push('| 迭代步数 | Eval PSNR (dB) | Eval SSIM | 高斯数量 |');
        lines.push('|---|---|---|---|');
        for (const ev of r.evalHistory) {
          lines.push(`| ${ev.step} | ${ev.psnr.toFixed(2)} | ${ev.ssim.toFixed(4)} | ${ev.splats ? ev.splats.toLocaleString() : '-'} |`);
        }
        lines.push('');
      }
    }
  } else {
    lines.push('- 暂无运行记录。');
    lines.push('');
  }

  lines.push('## 3. 官方对照组基线（Mip-NeRF 360 均值，引自 `tools/brush/README.md`）');
  lines.push('');
  lines.push('> 注：以下为公开基准集 Mip-NeRF 360 上 INRIA / gsplat / Brush 在同条件（30K 步）下的三方均值对比，不可与自采单物体场景的 PSNR 直接跨数据集比较。');
  lines.push('');
  lines.push('| 方法 | PSNR 均值 ↑ | SSIM 均值 ↑ | 高斯数量 (M) ↓ |');
  lines.push('|---|---|---|---|');
  lines.push('| INRIA 30K | 28.69 | 0.870 | 3.19 |');
  lines.push('| gsplat 30K | 28.95 | 0.870 | 3.25 |');
  lines.push('| **Brush 30K** | **29.01** | **0.875** | **1.65** |');
  lines.push('');

  lines.push('## 4. 3DGS 论文核心原理要点（Kerbl et al. 2023）');
  lines.push('');
  lines.push('1. **显式各向异性椭球表示（59 浮点属性 / 高斯）**：位置 (3) + 旋转四元数 (4) + 对数尺度 (3) + 不透明度 (1) + 球谐系数 (48，SH=3)。以 3D 协方差矩阵 $\\Sigma = R S S^T R^T$ 精确贴合物体表面各向异性几何。');
  lines.push('2. **可微瓦片光栅化（EWA Splatting）**：利用一阶雅可比线性近似将 3D 协方差投影到 2D 屏幕空间 $\\Sigma\' = J W \\Sigma W^T J^T$，按深度排序后执行前向 $\\alpha$-blending，避开 NeRF 沿光线大量采样 MLP 的开销，实现实时渲染。');
  lines.push('3. **自适应密度控制（ADC）**：依据视图空间位置梯度阈值触发小高斯 Clone 与大高斯 Split；周期性重置不透明度并剪枝透明或超大漂浮高斯。');
  lines.push('4. **球谐函数（SH）视角相关着色**：用低阶球谐系数表达随观察方向变化的高光与反射细节；当 `--sh-degree 0` 时退化为纯漫反射颜色。');

  const markdown = lines.join('\n');

  const csvRows = ['run_id,label,total_steps,sh_degree,max_resolution,max_splats,best_psnr,best_ssim,peak_step,final_splats,duration_sec'];
  for (const r of runs || []) {
    const cfg = r.config || {};
    const bestEval = r.bestEval;
    const lastCkpt = r.checkpoints && r.checkpoints.length ? r.checkpoints[r.checkpoints.length - 1] : null;
    csvRows.push([
      JSON.stringify(r.id),
      JSON.stringify(r.label || r.id),
      cfg.totalSteps ?? (lastCkpt?.step ?? ''),
      cfg.shDegree ?? (lastCkpt?.shDegree ?? ''),
      cfg.maxResolution ?? '',
      cfg.maxSplats ?? '',
      bestEval ? bestEval.psnr.toFixed(4) : '',
      bestEval ? bestEval.ssim.toFixed(5) : '',
      bestEval ? bestEval.step : '',
      lastCkpt ? lastCkpt.vertexCount : '',
      r.durationSec ? r.durationSec.toFixed(2) : '',
    ].join(','));
  }

  return { markdown, csv: '\uFEFF' + csvRows.join('\n') };
}
