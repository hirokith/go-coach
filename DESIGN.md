---
name: 弈灵 (Go Coach) · 夜弈暖灯 & 昼弈茶室
modes: night (default), day
---

# 弈灵设计规范（DESIGN.md）

> 面向「沉浸式围棋对弈体验」的双境设计系统。灵感融合 **ThreeRT 的物理光源哲学**（深墨暗室中一盏钨丝暖灯照亮实木棋盘）与 **Stringers 的 `craft-floor` 反 AI 模板纪律**。

## 1. 色彩令牌（Color Tokens）

所有界面配色统一通过 [src/styles.css](./src/styles.css) 的 `--go-*` 语义变量提供，严禁在业务组件内散落硬编码色值或 `theme === 'night' ? ...` 三元拼接。

### 夜弈暖灯（Night Tungsten · 默认）
| 语义变量 | 色值 | 用途 |
|---|---|---|
| `--go-bg-0` | `#07080b` | 棋室暗底、PWA 安全区底色 |
| `--go-surface-1` | `#0f1219` | 实底卡片与弹窗基面 |
| `--go-surface-glass` | `rgba(14, 17, 24, 0.76)` | 悬浮游戏坞站、右侧战术舱 |
| `--go-surface-2` | `#171b25` | 凹槽容器、分段底轨、输入框底 |
| `--go-surface-3` | `#232938` | 悬停态、次级激活态 |
| `--go-text-1` | `#f0ece4` | 骨白主正文（相对 `--go-surface-1` 对比度约 15.9:1） |
| `--go-text-2` | `#cfc9be` | 次级信息（相对 `--go-surface-1` 约 11.4:1，相对 `--go-surface-3` 约 8.8:1） |
| `--go-text-3` | `#9da3b0` | 弱化辅助文字（相对 `--go-surface-1` 约 7.4:1，相对 `--go-surface-3` 约 5.7:1） |
| `--go-accent` | `#ffb454` | 钨丝暖金（全站唯一光源级主强调色） |
| `--go-accent-strong` | `#ff8a2a` | 炽炭高光与主按钮起点 |
| `--go-accent-soft` | `rgba(255, 168, 72, 0.14)` | 暖光池与选中胶囊背景 |
| `--go-accent-ink` | `#1a1106` | 钨丝金主按钮前景墨字（对比度 > 9:1） |

### 昼弈茶室（Day Kaya · 可切换）
| 语义变量 | 色值 | 用途 |
|---|---|---|
| `--go-bg-0` | `#f3efe8` | 温润宣纸底色 |
| `--go-surface-1` | `#fcfaf6` | 宣纸实底卡片与弹窗 |
| `--go-surface-glass` | `rgba(252, 250, 246, 0.88)` | 悬浮毛玻璃坞站与战术舱 |
| `--go-surface-2` | `#eee8dc` | 凹槽容器、分段底轨、输入框底 |
| `--go-surface-3` | `#e3dbcc` | 悬停态、次级激活态 |
| `--go-text-1` | `#1c1917` | 松烟墨主正文 |
| `--go-text-2` | `#57534e` | 次级文字 |
| `--go-text-3` | `#78716c` | 弱化说明文字 |
| `--go-accent` | `#b85d14` | 茶室琥珀 |
| `--go-accent-strong` | `#9a4a0c` | 按下与深强调 |
| `--go-accent-soft` | `rgba(184, 93, 20, 0.11)` | 选中胶囊淡琥珀衬底 |
| `--go-accent-ink` | `#ffffff` | 深墨或茶珀主按钮白字 |

## 2. 空间与圆角层级（天圆地方 · 隐框金脊）

- **天圆**：围棋云子、木质碁笥、弈灵呼吸光核采用正圆（`rounded-full`）；语义性徽章、胶囊标签、开关轨道与进度条按需使用 `rounded-full`；
- **地方**：乌木漆器面板、弹窗、顶栏、技能盘统一收紧为挺拔利落的直方微倒角（`rounded-lg` `8px`），内嵌凹槽/令牌/比分卡统一 `rounded-md`（`6px`）；
- **隐框金脊**：拒绝满屏肥圆角双黄套框，`.go-lacquer-frame` 采用 `1px` 暗檀微边 + 顶边渐隐鎏金流光脊线（`::before`），并在主面板与弹窗上通过 `CornerFiligree` 叠加极简 L 型单线暗铜包角；
- **无框轻叉**：方形面板与弹窗右上角关闭键统一使用无底无框的直方轻隐按钮（`rounded-md`），消除圆饼抢视线。

## 2.5 字体与东方器物体系（Typography & Oriental Artifacts）

- **三层中国风字体栈**：`--go-font-brush`（`Ma Shan Zheng` 马善政行楷）用于山门大标题、战报匾额与印章落款；`--go-font-display`（`LXGW WenKai` 霞鹜文楷，原生 400/700 双字重）用于按钮、牌匾与段位标题；正文搭配 `Noto Serif SC` 思源宋体保证长文与数字清晰度。
- **印章与铭牌**：`.go-seal` 系列提供朱砂 / 翠玉方印与阴刻质感，配合 `BoardTacticalCard` 与战报匾额区分正解、误着与胜负状态。
- **器物按键与弹窗**：`.go-btn-*` 采用 `3px` 立体底托与按压下沉反馈；`.go-lacquer-frame` 采用直方微倒角隐退微边与顶边鎏金流光脊线（由 `GameModalShell` 统一封装），并配套 `GameSwitch` 立体拨杆与 `GameTokenPicker` 棋牌令牌阵替换原生表单控件。

## 3. 动效与声学准则（60fps & Game Juice）

- **棋盘触感**：落子弹簧微缩（`240ms cubic-bezier(0.2, 1.35, 0.35, 1)`）、金色扩散冲击涟漪（`560ms`）、提子收缩消散残影（`340ms`）；
- **生命体征**：`SpiritOrb` 呼吸光核仅使用 `transform` / `opacity` 合成层动画，分别映射静谧（琥珀）、推演（靛蓝）、妙手（翠玉）、警觉（朱砂）、朗读（金波）；
- **物理声学**：纯 Web Audio API 实时合成那智黑石/蛤碁石叩击榧木声、入盒提子叠音、停一手轻叩、错题清磬与终局五声琶音（默认开启，可随时静音）；
- **无障碍与低功耗**：WebGL2 折射光场严格限制 `~28fps` 且页面隐藏时停止绘制；遵循 `prefers-reduced-motion: reduce` 自动降级为静态画面并禁用位移特效。

## 4. 工艺红线（Refuse）

- 禁止蓝紫霓虹渐变或无光源语义的廉价赛博发光；
- 禁止在亮黄/浅琥珀底色上使用小号纯白字（夜弈主按钮统一配 `#1a1106` 深墨字）；
- 禁止裸 `<button>` 违反 `test/touchTargets.test.ts` 的触屏最小热区规则；
- 禁止破坏 `index.html` 与 `src/styles.css` 的 iPadOS PWA 安全区防模糊结构。
