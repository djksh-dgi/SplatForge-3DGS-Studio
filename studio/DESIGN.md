---
version: "2.0"
name: SplatForge-3DGS-Studio-Apple
basedOn: apple (awesome-design-md)
description: "Apple-standard gallery & Pro Studio design system for SplatForge 3DGS Studio. Alternates Apple Pure White (#ffffff) and Parchment (#f5f5f7) utility surfaces with Pure Black (#000000) / Near-Black (#161617) Cinema Pro stages (3D Gaussian Viewport, Live Telemetry Hero, Eval Stage). Strictly unified around a single Action Blue (#0071e3 / #0066cc light, #2997ff dark) accent, full-pill CTAs, 18px Store utility cards, 4-voice Apple editorial typography (Display / Editorial Serif / UI Text / Mono) using zero-latency local fonts, and fluid Apple spring/deceleration micro-interactions."

colors:
  primary: "#0071e3"
  primary-hover: "#0077ed"
  primary-pressed: "#0066cc"
  primary-on-dark: "#2997ff"
  ink: "#1d1d1f"
  ink-muted-80: "#333336"
  ink-secondary: "#6e6e73"
  ink-tertiary: "#86868b"
  canvas: "#ffffff"
  canvas-parchment: "#f5f5f7"
  surface-pearl: "#fafafc"
  surface-frosted-light: "rgba(251, 251, 253, 0.82)"
  surface-frosted-dark: "rgba(22, 22, 23, 0.78)"
  surface-black: "#000000"
  surface-tile-1: "#161617"
  surface-tile-2: "#1d1d1f"
  surface-tile-3: "#272729"
  hairline: "rgba(0, 0, 0, 0.08)"
  hairline-strong: "rgba(0, 0, 0, 0.14)"
  hairline-on-dark: "rgba(255, 255, 255, 0.12)"
  on-primary: "#ffffff"
  on-dark: "#f5f5f7"
  on-dark-muted: "#a1a1a6"
  semantic-ok: "#248a3d"
  semantic-ok-dark: "#30d158"
  semantic-warn: "#b25000"
  semantic-warn-dark: "#ff9f0a"
  semantic-err: "#d70015"
  semantic-err-dark: "#ff453a"

typography:
  display: "'SF Pro Display', 'Segoe UI Variable Display', 'Myriad Pro', 'Noto Sans SC', -apple-system, sans-serif"
  editorial: "'New York', 'Minion Pro', 'Sitka Display', 'Noto Serif SC', Georgia, serif"
  text: "'SF Pro Text', 'Segoe UI Variable Text', 'Noto Sans SC', -apple-system, sans-serif"
  mono: "'SF Mono', 'Cascadia Mono', 'Cascadia Code', ui-monospace, monospace"
  weights: [300, 400, 600]
  scale:
    page-hero: { size: "34px", weight: 600, lineHeight: 1.12, tracking: "-0.028em" }
    editorial-lead: { size: "15.5px", weight: 400, lineHeight: 1.5, tracking: "-0.005em" }
    card-title: { size: "17px", weight: 600, lineHeight: 1.24, tracking: "-0.022em" }
    kpi-figure: { size: "30px", weight: 600, lineHeight: 1.08, tracking: "-0.032em" }
    body: { size: "14px", weight: 400, lineHeight: 1.47, tracking: "-0.014em" }
    caption: { size: "12.5px", weight: 400, lineHeight: 1.4, tracking: "-0.008em" }
    fine-print: { size: "11px", weight: 400, lineHeight: 1.3, tracking: "0.06em" }

rounded:
  none: "0px"
  xs: "6px"
  sm: "10px"
  md: "12px"
  lg: "18px"
  xl: "24px"
  pill: "9999px"

motion:
  ease-apple: "cubic-bezier(0.22, 1, 0.36, 1)"
  ease-sheet: "cubic-bezier(0.32, 0.72, 0, 1)"
  ease-spring: "cubic-bezier(0.34, 1.42, 0.64, 1)"
  t-press: "140ms"
  t-ui: "240ms"
  t-glide: "360ms"
  t-reveal: "460ms"
---

# SplatForge 3DGS Studio — Apple Web Standard Design System (v2.0)

## 1. Visual Theme & Atmosphere
Museum-gallery photography-first clarity meets Apple Pro Studio precision. Inspired directly by `apple.com`, Apple Store configurators, and macOS Sequoia / visionOS materials:
- **Daylight Gallery Default + Dark Pro Cinema Contrast**: Primary workspace surfaces alternate crisp **Apple Parchment (`#f5f5f7`)** and **Pure White (`#ffffff`)** `18px` utility cards with zero cluttered chrome, while media-centric stages (**3D Gaussian Viewport `#000000`**, **Live Training Telemetry Pro Hero `#161617`**, and **Eval Ground-Truth vs Render Stage `#161617`**) shift naturally into **Apple Pro Dark** so photography, splats, and curves speak with maximum luminance contrast.
- **Full Theme Parity**: One subtle topbar toggle smoothly cross-fades between **Daylight Gallery (Light)** and **Mac Pro Dark (Dark)** with independent WCAG AA (`≥4.5:1`) contrast tokens.

## 2. Color Palette & Roles
- **Single Brand Accent**: **Action Blue (`#0071e3` / `#0066cc`)** on light surfaces and **Sky Link Blue (`#2997ff`)** on dark cinema tiles. Reserved strictly for primary pill CTAs, links, active telemetry highlights, and keyboard focus rings. No second brand hue.
- **Zero Decorative Gradients**: Depth arises solely from surface alternation (`#f5f5f7` ↔ `#ffffff` ↔ `#161617`), calibrated translucent vibrancy (`backdrop-filter: saturate(180%) blur(20px)`), crisp `1px` hairlines (`rgba(0,0,0,0.08)`), and Apple's signature photographic shadow (`0 12px 32px rgba(0,0,0,0.12)` / `3px 5px 30px rgba(0,0,0,0.22)`).

## 3. Four-Voice Apple Typography System
Built entirely on zero-latency locally installed high-craft Windows/CJK typefaces so rendering is immediate and razor-sharp:
1. **Display (`--font-display`)**: `SF Pro Display / Segoe UI Variable Display / Myriad Pro / Noto Sans SC` — tight negative tracking (`-0.028em`), weight `600` (never heavy `700+`), plus airy `300` light leads.
2. **Editorial Serif (`--font-editorial`)**: `New York / Minion Pro / Sitka Display / Noto Serif SC` — restrained Apple News/Awards editorial voice for chapter eyebrows, gallery subtitles, empty-hero taglines, and guide/report prefaces.
3. **UI Text (`--font-text`)**: `SF Pro Text / Segoe UI Variable Text / Noto Sans SC` — strictly adheres to Apple's `300 / 400 / 600` weight ladder (weight `500` intentionally absent) with editorial `1.47` line-height.
4. **Technical Mono (`--font-mono`)**: `SF Mono / Cascadia Mono / Cascadia Code` — `tabular-nums` on every live counter, PSNR, step, resolution, path, and log line.

## 4. Component Stylings
- **Buttons**: Full-pill (`9999px`) Action Blue primary CTAs, Ghost Blue outline pills, Pearl secondary pills, and `10px`-radius utility buttons. Every interactive button implements Apple's signature **`transform: scale(0.96)`** tactile press micro-interaction.
- **Sliding Liquid-Glass Segmented Controls**: Topbar tabs, pipeline mode switch, 3D viewport mode switch, and photo filters feature a real JS-measured gliding thumb indicator (`340ms cubic-bezier(0.32, 0.72, 0, 1)`).
- **iOS/macOS Spring Switches**: Crisp pill tracks (`#34c759` / `#0071e3`) with elevated circular white thumb and spring overshooting travel.
- **Store Utility Cards**: `18px` corner radius, pure white `#ffffff` fill on `#f5f5f7` parchment, `1px solid rgba(0,0,0,0.08)` hairline, generous `24px` padding.

## 5. Fluid Apple Motion System
- **Panel & Stagger Reveals**: Smooth fade + `10px` upward deceleration (`420ms cubic-bezier(0.22, 1, 0.36, 1)`) with subtle per-tile stagger on photo sheets and KPI cells.
- **Animated Modal & Lightbox Lifecycles**: True enter AND exit animations (blur scrim fade + scale `0.94 → 1.0`) before hiding.
- **Animated SVG Telemetry Curves**: Smooth `stroke-dashoffset` line drawing + interactive frosted glass crosshair tooltips.
- **Smooth Grid-Row Drawers**: Log console and disclosures glide open/closed via `grid-template-rows: 0fr → 1fr` instead of hard snapping.
- **Accessibility**: Full `prefers-reduced-motion: reduce` override disables non-essential motion cleanly.
