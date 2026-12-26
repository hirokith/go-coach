<p align="center">
  <img src="./public/favicon.svg" width="84" height="84" alt="弈灵 Sai Logo" />
</p>

<h1 align="center">弈灵 · Sai</h1>

<p align="center">
  <strong>懂少儿级位、讲通俗中文棋理的 19 路围棋 AI 陪练与复盘工作台</strong>
</p>

<p align="center">
  免装客户端、免配显卡环境，浏览器即开即用；iPad 添加至主屏幕即享原生级 PWA 体验。
</p>

<p align="center">
  <a href="https://sai.tensio.cc"><img src="https://img.shields.io/badge/在线体验-sai.tensio.cc-6D28D9?style=flat-square" alt="在线体验" /></a>
  <img src="https://img.shields.io/badge/Engine-KataGo_b18_·_WebGPU-1B1534?style=flat-square" alt="KataGo b18 WebGPU" />
  <img src="https://img.shields.io/badge/Platform-iPadOS_PWA_·_Touch_First-059669?style=flat-square" alt="iPadOS PWA Touch First" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License GPL-3.0" /></a>
</p>

<p align="center">
  <a href="https://sai.tensio.cc">在线体验</a> ·
  <a href="#为什么做弈灵">解决什么痛点</a> ·
  <a href="#界面与核心场景">核心功能与界面</a> ·
  <a href="#30-秒上手">30 秒上手</a> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="#本地开发与自部署">本地开发与自部署</a>
</p>

<p align="center">
  <img src="./docs/screenshots/hero-review.png" alt="弈灵复盘与分步推演工作台" width="100%" />
</p>

---

## 为什么做弈灵

市面上不少围棋软件要么是面向高手的专业分析仪（满屏胜率数字，孩子看不懂），要么在平板上点不准 19 路小格子。弈灵从学棋者与家长的真实痛点出发重新设计：

| 常见困扰 | 弈灵的解法 |
| --- | --- |
| **AI 一上来就太强，入门即劝退** | 校准 **25 级 → 1 级 → 6 段** 国内标准阶梯：启蒙期还原贴身扭打与漏看打吃，进阶级接入 `humanv0` 真人棋风；对局中可随时内联调级，平滑升降级保护学棋信心 |
| **满屏冰冷数字，复盘像看天书** | **先算准、再讲人话**：本地引擎先做四路对比验算锁定战术事实，AI 老师再用对应水平听得懂的中文拆解，支持 **手指画圈提问**、**正解 vs 实战吃亏分步推演** 与中文语音朗读 |
| **iPad 上 19 路格子太小总点歪** | 专为平板打磨 **防误触就近确认胶囊**（准星滑选、边角自动翻转、原地连点双通道），全站触控设备自动保障 `>= 36px` 舒适命中热区 |
| **外部棋谱复盘太折腾** | **野狐 / 弈客分享链接直连**、SGF 文本与文件导入导出、实盘与棋书 **双模式拍照识谱**；实战恶手自动归集进 **无剧透错题本**，上盘闯关反复巩固 |

---

## 界面与核心场景

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/home-hub.png" alt="弈灵对弈中心首页" />
      <p align="center"><strong>对弈中心与续弈</strong> · 3D 迷你棋盘一键续弈、自选级段位开局、待练错题直达与棋力成长追踪</p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/play-touch-judgment.png" alt="实时形势判断与平板对弈" />
      <p align="center"><strong>实时形势判断与平板对弈</strong> · 棋盘逐点归属高亮与目数态势卡，支持中国规则自动/手动死子点目结算</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/import-kifu.png" alt="全渠道导入棋谱" />
      <p align="center"><strong>全渠道一键导谱</strong> · 支持野狐 / 弈客公开分享链接直连、本地 SGF 文件，以及双模式拍照识谱转 SGF</p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/drills-book.png" alt="实战错题特训本" />
      <p align="center"><strong>实战错题特训本</strong> · 自动收录失误与恶手并按冲断、双打吃、气紧等弱点筛选，一键回原局面防剧透重练</p>
    </td>
  </tr>
</table>

---

## 30 秒上手

- **浏览器直达**：打开 [https://sai.tensio.cc](https://sai.tensio.cc)，无需安装软件或配置 Python / CUDA。
- **iPad / iPhone 推荐用法**：使用 Safari 打开 → 点击分享按钮 → **「添加到主屏幕」**，获得全屏无地址栏的原生级触控体验。
- **离线可用**：首次加载后 KataGo 权重永久缓存在本机 OPFS，后续打开秒进棋盘，弱网或离线也能继续对弈与复盘。

---

## 工作原理

弈灵采用 **「算力归本地 · 状态归边缘云 · 讲解归大模型」** 的三层分工，从架构上杜绝大模型裸算围棋产生的死活与目数幻觉：

<p align="center">
  <img src="./docs/architecture.svg" alt="弈灵 (Sai) 系统架构图" width="100%" />
</p>

**工程亮点**
- **双网 `@F16@` 半精度同源分发 + 三层离线缓存**：主网 `kata1-b18c384nbt`（约 `46.6 MB`）与人类棋风网 `b18c384nbt-humanv0`（约 `47.3 MB`）按 `OPFS → Cache Storage → 8 MB 分片 IndexedDB` 持久化存储；Worker 回源官方 FP32 镜像时仅写 `.bin.gz` 键名，避免污染 `.f16.bin.gz`。
- **真机数据驱动的 WebGPU 推理调度**：主网按 `{1, 2, 4, 8}` 动态分档 Batch，`humanv0` 固定 `batch=1`，剔除无效 `humanSL` 查询；落子触发单批次四路快读并预热评估缓存供 AI 应手复用。设置页内置性能基准剖析并支持上报 `/api/bench`。
- **锁屏断连续传与离线兜底**：基于 Cloudflare Durable Objects 与 WebSocket Hibernation 持久化会话状态，iPad 息屏期间讲解继续落库；未连接云端模型时自动切换本地棋理简评。
- **双密度触控原语与源码守门**：基于 Catalyst 式原语与 `any-pointer-coarse` 媒体查询兼顾桌面紧凑度与平板 `>= 36px` 触控热区，由 `test/touchTargets.test.ts` 在 CI / 单测中拦截过小按钮退化。

---

## 本地开发与自部署

### 快速跑通（3 步）

1. **安装依赖**：
   ```bash
   pnpm install
   ```
2. **创建 `.dev.vars` 配置纯服务端环境变量**：
   ```ini
   # auto（默认，配置了 GEMINI_API_KEY 时优先走 Gemini）| gemini | openai
   LLM_PROVIDER=gemini

   # Google Gemini（兼容 GOOGLE_API_KEY）
   GEMINI_API_KEY=AIzaSy...
   GEMINI_MODEL_FAST=gemini-4-hydrogen
   GEMINI_MODEL_DEEP=gemini-4-hydrogen

   # OpenAI（可选）
   # OPENAI_API_KEY=sk-...
   # OPENAI_MODEL_FAST=gpt-6-luna
   # OPENAI_MODEL_DEEP=gpt-6-luna

   # 可选：家庭访问口令（同时保护 /api/session/*、/api/bench 与 /api/yike-sgf）
   FAMILY_PASSCODE=
   ```
3. **启动本地服务**：
   ```bash
   # 边缘后端 + 静态页面（端口 8787，自动探测本机代理桥接 Gemini / OpenAI）
   pnpm dev:worker

   # 可选：前端 HMR 开发服务（端口 5173）
   pnpm dev
   ```

<details>
<summary>展开查看：@F16@ 半精度模型打包、R2 上传、构建校验、目录结构与 PWA 图标生成</summary>

#### 类型检查、单元测试与构建

```bash
pnpm run typecheck && pnpm run test && pnpm run build
```

#### `@F16@` 半精度模型打包与部署

```bash
# 将官方权重转为体积减半的 @F16@ 格式（单网由 ~94 MB 压至 ~47 MB）
pnpm pack:f16 ./kata1-b18c384nbt.bin.gz ./kata1-b18c384nbt.f16.bin.gz
pnpm pack:f16 ./b18c384nbt-humanv0.bin.gz ./b18c384nbt-humanv0.f16.bin.gz

# 上传至远端 Cloudflare R2 桶
pnpm exec wrangler r2 object put go-coach-models/kata1-b18c384nbt.f16.bin.gz \
  --file ./kata1-b18c384nbt.f16.bin.gz \
  --content-type application/octet-stream \
  --remote
pnpm exec wrangler r2 object put go-coach-models/b18c384nbt-humanv0.f16.bin.gz \
  --file ./b18c384nbt-humanv0.f16.bin.gz \
  --content-type application/octet-stream \
  --remote

# 构建并部署 Worker 与静态资源（保留线上环境变量）
pnpm run deploy
```

> 老设备若想立刻释放本地旧的 ~200 MB FP32 缓存并拉取新的 ~94 MB `@F16@` 权重，在应用「设置」中点击一次「清理模型缓存」即可。

#### 目录结构速览

| 目录 | 职责 |
| --- | --- |
| `src/engine/` | KataGo 模型解析（`@BIN@`/`@F16@`）、TF.js WebGPU/WASM 推理与动态分档、PUCT MCTS、四路快读、三层缓存与真机基准 |
| `src/core/` | 19×19 棋盘规则、SGF 编解码、野狐导入、级段位校准、棋理提取、圈选几何解析、推演幻灯片与路由 |
| `src/components/` & `src/hooks/` | 工作台视图、19路 SVG 棋盘与浮标、推演/结算覆盖层、AI 教练面板、错题特训、双密度按钮原语与业务 Hooks |
| `src/kifu-ocr/` | 四角透视矫正与双模式棋子/手数识别流水线 |
| `src/pwa/` | PWA 运行态探测、安装与更新辅助 |
| `worker/` | Cloudflare Worker 入口（`/r2-models/*`、`/api/bench`、`/api/yike-sgf`、`/api/session/:gameId/*`）与 `GameCoachDO` |
| `shared/` | 前后端共用协议、类型、基准校验、弈客提取协议与 R2 模型键名映射 |
| `scripts/` | TF.js WASM 拷贝、`@F16@` 打包、PWA 图标生成、SW 版本注入与本地代理启动器 |
| `test/` | Vitest 单元测试与触控热区源码守门测试 |

#### 重新生成 PWA 图标

`public/icons/*.png` 已随仓库提交，常规安装与构建无需额外系统依赖。修改 `public/favicon.svg` 后如需重跑 `pnpm run generate:pwa-icons`，请先安装 `rsvg-convert`（`brew install librsvg` 或 `sudo apt install librsvg2-bin`）。

</details>

---

## 致谢与协议

- 核心模型与思路致谢：[KataGo](https://github.com/lightvector/KataGo) · [Sir-Teo/web-katrain](https://github.com/Sir-Teo/web-katrain) · [KilledByAPixel/GoYomi](https://github.com/KilledByAPixel/GoYomi)
- 完整架构说明详见 [`docs/PLAN.md`](./docs/PLAN.md)，第三方声明详见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)
- 本项目基于 [`GPL-3.0`](./LICENSE) 协议开源
