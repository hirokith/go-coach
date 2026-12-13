---
name: Go Coach (围棋教练)
colors:
  surface: '#f8f7f4'
  surface-dim: '#e7e5e4'
  surface-bright: '#ffffff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#fafaf9'
  surface-container: '#f5f5f4'
  surface-container-high: '#e7e5e4'
  surface-container-highest: '#d6d3d1'
  on-surface: '#1c1917'
  on-surface-variant: '#57534e'
  inverse-surface: '#1c1917'
  inverse-on-surface: '#fafaf9'
  outline: '#78716c'
  outline-variant: '#e7e5e4'
  surface-tint: '#075985'
  primary: '#1c1917'
  on-primary: '#ffffff'
  primary-container: '#292524'
  on-primary-container: '#e7e5e4'
  inverse-primary: '#d6d3d1'
  secondary: '#075985'
  on-secondary: '#ffffff'
  secondary-container: '#f0f9ff'
  on-secondary-container: '#0c4a6e'
  tertiary: '#b45309'
  on-tertiary: '#ffffff'
  tertiary-container: '#fffbeb'
  on-tertiary-container: '#78350f'
  error: '#e11d48'
  on-error: '#ffffff'
  error-container: '#ffe4e6'
  on-error-container: '#9f1239'
  primary-fixed: '#e7e5e4'
  primary-fixed-dim: '#d6d3d1'
  on-primary-fixed: '#1c1917'
  on-primary-fixed-variant: '#44403c'
  secondary-fixed: '#e0f2fe'
  secondary-fixed-dim: '#bae6fd'
  on-secondary-fixed: '#0c4a6e'
  on-secondary-fixed-variant: '#0369a1'
  tertiary-fixed: '#fef3c7'
  tertiary-fixed-dim: '#fde68a'
  on-tertiary-fixed: '#78350f'
  on-tertiary-fixed-variant: '#92400e'
  background: '#f8f7f4'
  on-background: '#1c1917'
  surface-variant: '#e7e5e4'
typography:
  headline-md:
    fontFamily: System Sans (PingFang SC / Inter)
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.015em
  title-sm:
    fontFamily: System Sans (PingFang SC / Inter)
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
  body-sm:
    fontFamily: System Sans (PingFang SC / Inter)
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 18px
  label-xs:
    fontFamily: System Sans (PingFang SC / Inter)
    fontSize: 10px
    fontWeight: '700'
    lineHeight: 14px
---

# Design System: Go Coach (围棋教练)

## 1. Visual Theme & Atmosphere
Go Coach embodies a calm, tactile "Warm Washi & Kaya Wood" studio aesthetic tailored for focused 19×19 Go gameplay, AI-assisted review, and structured mistake drilling. Resting on a soft warm-paper canvas (`#f8f7f4`), the interface pairs crisp white elevated cards (`#ffffff`) and warm stone neutrals with subtle hairline borders (`stone-200`) to keep visual noise minimal so the wooden Go board and black-and-white stones remain the undisputed focal point.

The overall mood is scholarly, composed, and responsive—balancing high information density in the AI coach panel with generous breathing room around the board. Rather than relying on heavy drop shadows or saturated gradients, depth is communicated through whisper-quiet surface elevation (`shadow-2xs`, `shadow-xs`), tactile pill-segmented controls, and purposeful semantic accents for study mode, progress banners, and tactical alerts.

## 2. Color Palette & Roles

### Primary Foundation
- **Warm Washi Paper** (`#f8f7f4`) — Root page background (`bg-[#f8f7f4]`) and PWA theme color, reducing eye strain during long study sessions.
- **Pure Studio White** (`#ffffff`) — Elevated panel surfaces (`CoachPanel`, action buttons, active segmented tabs).
- **Soft Stone Wash** (`#f5f5f4` / `stone-100`) — Recessed segmented control tracks, secondary button fills, and subtle badge backgrounds.
- **Warm Hairline** (`#e7e5e4` / `stone-200`) — Crisp 1px borders framing cards, inputs, and toolbar buttons.

### Accent & Interactive
- **Sumi Ink Charcoal** (`#1c1917` / `stone-900`) — Primary brand mark, active primary navigation tab text, toast notifications, and primary emphasis.
- **Calm Study Sky** (`#075985` / `sky-800` & `#f0f9ff` / `sky-50`) — Active review ("复盘") mode indicator, move-timeline scrubber bar, and analytical highlights.
- **Kaya Amber Warmth** (`#fffbeb` / `amber-50` & `#fde68a` / `amber-200`) — Model loading progress banners, text selection tint (`amber-200/60`), and subtle warm highlights.

### Typography & Text Hierarchy
- **Primary Ink** (`#1c1917` / `stone-900` & `#0c0a09` / `stone-950`) — Headings, panel titles ("围棋老师"), and bolded coach insights.
- **Secondary Slate Stone** (`#44403c` / `stone-700`) — Toolbar button labels and interactive control text.
- **Muted Pebble** (`#78716c` / `stone-500` & `#a8a29e` / `stone-400`) — Status indicators, secondary metadata, and loading labels ("读盘中").

### Functional States
- **Tactical Alert Rose** (`#e11d48` / `rose-600`, `#ffe4e6` / `rose-100`) — Mistake counter badges in navigation, error banners, and retry CTAs.
- **Board Demo Highlights** — Semantic green rings for optimal moves ("正"), red rings for mistakes ("误"), and blue rings for focal points on the SVG board.

## 3. Typography Rules

### Hierarchy & Weights
- **App Title (`h1`)**: `16px` (`text-base`), `font-semibold` (600), `tracking-tight`, `#1c1917`.
- **Panel Heading (`h2`)**: `14px` (`text-sm`), `font-semibold` (600), `#1c1917`.
- **Toolbar & Control Copy**: `12px` (`text-xs`), `font-semibold` (600) or `font-medium` (500), crisp legibility with `antialiased` rendering.
- **Micro Badges & Counters**: `10px–11px` (`text-[10px]` / `text-[11px]`), `font-bold` (700) or `font-medium` (500).
- **Telemetry & Percentages**: Monospace (`font-mono`) for engine loading percentages and coordinate references.

### Spacing Principles
- Compact vertical rhythm (`py-1`, `py-1.5`, `py-2.5`) inside toolbars and segmented pills to maximize viewport space for the 19×19 board.
- Relaxed line-height (`leading-relaxed`) inside AI coach explanations and error details for comfortable reading.

## 4. Component Stylings

### Buttons
- **Toolbar Secondary Buttons**: `rounded-xl` (12px), `border border-stone-200`, `bg-white`, `px-3 py-1.5`, `text-xs font-semibold text-stone-700`, `shadow-2xs`, subtle hover shift (`hover:bg-stone-50`).
- **Soft Neutral Buttons**: `rounded-lg` (8px), `bg-stone-100`, `px-3 py-1.5`, `text-xs font-semibold text-stone-700`, `hover:bg-stone-200`, `disabled:opacity-40`.
- **Destructive / Retry CTAs**: `rounded-lg` (8px), `bg-rose-600`, `text-white`, `hover:bg-rose-700`.

### Cards & Containers
- **Coach Panel (`aside`)**: `rounded-2xl` (16px), `border border-stone-200/90`, `bg-white`, `shadow-xs`, structured with a fixed header (`border-b border-stone-100 px-4 py-3`), scrollable message body, and pinned footer.
- **Status Banners**: `rounded-xl` (12px) or `rounded-2xl` (16px) with tinted backgrounds (`bg-amber-50/90` or `bg-sky-50/60`) and matching soft borders.

### Navigation
- **Segmented Mode Switcher**: Pill-like container (`rounded-xl border border-stone-200/90 bg-stone-100/80 p-0.5 text-xs`) housing four tabs ("对弈", "复盘", "棋谱库", "错题本"). Active tab elevates with `bg-white shadow-2xs` and `rounded-lg`.

### Domain-Specific Components
- **19×19 Interactive SVG Board (`Board19Svg`)**: 1024×1024 SVG coordinate space with soft kaya-wood grain, shaded black/white stones, optional liberty warnings, touch-safe crosshair confirmation, and freehand lasso selection overlay.
- **Floating Toast**: `rounded-full bg-stone-900/92 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur`.

## 5. Layout Principles

### Grid & Structure
- **Centered Max-Width**: `max-w-7xl` (`1280px`) with responsive horizontal padding (`px-4 sm:px-6`).
- **Desktop Dual-Column Workbench (`lg:`)**: Locked single-viewport height (`min-h-dvh`, `lg:overflow-hidden`) using `lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.82fr)]` and `gap-4`. Left column centers the 19×19 board and move scrubber; right column houses the independently scrollable `CoachPanel`.

### Whitespace Strategy
- Built on a 4px/8px Tailwind spacing scale (`gap-1.5`, `gap-2.5`, `gap-4`, `p-0.5` to `px-6`).
- Keeps header and control bars compact (`shrink-0`) so the board scales cleanly on laptops and iPads.

### Responsive Behavior & Touch
- Single-column stacked layout on mobile/tablet (`grid-cols-1`), transitioning to side-by-side split on `lg:` (`1024px+`).
- Touch-optimized board interactions (`touch-action: none` during lasso selection, two-tap confirmation option for mobile/iPad precision).

## 6. Design System Notes for Stitch Generation

### Language to Use
Describe interfaces as a **"warm Japanese-inspired Go studio workbench on soft washi-paper background (#f8f7f4)"** with **"crisp white cards, stone-gray hairline borders, and tactile rounded-xl controls."** Emphasize clarity, calm focus, and low-glare contrast.

### Color References
- Warm Washi Paper background (`#f8f7f4`)
- Pure Studio White cards (`#ffffff`) with Warm Hairline borders (`#e7e5e4`)
- Sumi Ink Charcoal primary accents (`#1c1917`)
- Calm Study Sky for review/analysis mode (`#075985` / `#f0f9ff`)
- Tactical Alert Rose for mistake badges (`#e11d48` / `#ffe4e6`)

### Component Prompts
- *"A desktop dual-column Go coaching workbench on a warm #f8f7f4 paper background, featuring a compact top navigation bar with a 4-tab segmented switcher, a 19×19 wooden Go board on the left, and a crisp white rounded-2xl AI coach chat panel on the right."*
- *"A clean rounded-2xl mistake drills card view with warm stone borders, rose count badges, and tactile rounded-xl action buttons."*

### Incremental Iteration
Keep the board area uncluttered and high-contrast; reserve saturated colors strictly for semantic states (study mode sky blue, mistake rose, loading amber) so stone placement and board annotations remain immediately readable.
