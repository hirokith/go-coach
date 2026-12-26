# 弈灵 (Sai)

面向少儿学棋与进阶复盘的 **19×19 本地 KataGo `b18` 推理 + Cloudflare Durable Objects 有状态 AI 教练** 工作台。

- 线上地址：https://sai.tensio.cc
- 架构与方案说明：[`docs/PLAN.md`](./docs/PLAN.md)

## 核心特性

- **19×19 本地 KataGo `b18` 双网推理与动态 Batch**：基于 TensorFlow.js（WebGPU / 多线程 WASM）在专用 Web Worker 中串行调度 [`kata1-b18c384nbt`](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz) 主网与 [`b18c384nbt-humanv0`](https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz) 人类棋风网。主网在 GPU 下按 `{1, 2, 4, 8}` 动态分档执行，`humanv0` 固定 `batch=1`；玩家落子触发单批次四路快读并预热评估缓存供 AI 应手复用。模型通过同源 R2 以 `@F16@` 半精度格式分发（主网约 `46.6 MB`、人类网约 `47.3 MB`），客户端按 `OPFS → Cache Storage → 8 MB 分片 IndexedDB` 三层持久化缓存；设置页内置真机性能基准剖析与 `/api/bench` R2 上报。
- **国内标准级段位校准（25级 → 1级 → 6段）**：`25级~10级` 采用本土少儿启蒙吃子与打吃漏看率模型，`9级~2段` 衔接 `humanv0` 真人棋风分布，`3段~6段` 走 MCTS 搜索择优。支持对局中内联调级、一键实时形势判断、中国规则自动/手动死子点目结算与升降级记录。
- **结构化棋理提取 + 有状态 AI 教练**：本地四路对比（`before` / `after` / `threat` / `baseline`）生成 `MoveFactSheet`；Cloudflare Durable Objects (SQLite) 配合 WebSocket Hibernation 广播流式讲解并支持断连续传。服务端通过环境变量切换 **Google Gemini**（默认 `gemini-4-hydrogen`）或 **OpenAI**（默认 `gpt-6-luna`），支持客户端 `analyze_variation` 本地摆图验算、棋盘手指套索/涂抹圈选提问、复盘专注步进推演卡（正解 vs 实战吃亏）、防剧透错题特训、中文语音朗读及离线本地棋理降级。
- **多渠道棋谱导入导出**：支持**野狐围棋（FoxWQ）分享链接直连导入**（自动归一化百分制贴目）、**弈客围棋（Yike）公开分享链接提取**（Cloudflare Browser Run + R2 缓存，接口 `/api/yike-sgf`）、SGF 文本/文件导入导出，以及**双模式拍照识谱转 SGF**（四角单应性透视矫正切分 361 格，支持实拍摆子局面与书本印刷手数棋谱）。
- **iPad 优先 PWA 与双密度触控体验**：多视图路由工作台（首页 `/`、对弈 `/g/:id`、复盘 `/review/:id`、棋谱库 `/games`、错题本 `/drills`、成长统计 `/stats`）；App Shell Service Worker 自动注入并保留 `COOP/COEP` 隔离头且不拦截模型缓存，支持离线启动与热更新提示；提供平板就近落子确认胶囊（准星滑选、边角自动翻转、原地再点双通道确认）与 Catalyst 式双密度触控原语（`any-pointer-coarse` 下自动保证 `>= 36px` 命中热区，由 `test/touchTargets.test.ts` 守门）。

## 目录结构

| 目录 | 职责 |
| --- | --- |
| `src/engine/` | KataGo 模型解析（`@BIN@`/`@F16@`）、TF.js WebGPU/WASM 推理与动态分档、PUCT MCTS、四路快读、三层模型缓存与真机基准 |
| `src/core/` | 19×19 棋盘规则、SGF 编解码、野狐导入、级段位校准、棋理提取、圈选几何解析、推演幻灯片与路由辅助 |
| `src/components/` & `src/hooks/` | 工作台视图、棋盘 SVG 与浮标、推演/结算覆盖层、AI 教练面板、错题特训、双密度按钮原语及业务 Hooks |
| `src/kifu-ocr/` | 四角透视矫正与双模式棋子/手数识别流水线 |
| `src/pwa/` | PWA 运行态探测、安装与更新辅助 |
| `worker/` | Cloudflare Worker 入口（`/r2-models/*`、`/api/bench`、`/api/yike-sgf`、`/api/session/:gameId/*`）与 `GameCoachDO` |
| `shared/` | 前后端共用协议、类型、基准报告校验、弈客提取协议与 R2 模型键名映射 |
| `scripts/` | TF.js WASM 拷贝、`@F16@` 离线打包、PWA 图标生成、SW 预缓存版本注入及本地代理启动器 |
| `test/` | Vitest 单元测试与触控热区源码守门测试 |

## 本地开发与校验

1. 安装依赖：
   ```bash
   pnpm install
   ```
2. 创建 `.dev.vars` 配置纯服务端环境变量：
   ```ini
   # 可选：auto（默认，配置了 GEMINI_API_KEY 时优先走 Gemini）| gemini | openai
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
3. 启动本地开发服务：
   ```bash
   # 终端 1：边缘后端 + 静态页面（端口 8787，自动探测本机代理桥接 Gemini/OpenAI）
   pnpm dev:worker

   # 终端 2（可选）：前端 HMR 开发服务（端口 5173）
   pnpm dev
   ```
4. 类型检查、单元测试与生产构建：
   ```bash
   pnpm run typecheck && pnpm run test && pnpm run build
   ```

## `@F16@` 模型打包与部署

Worker 回源官方 FP32 镜像时仅写入 `.bin.gz` 键名，不会污染 `.f16.bin.gz`。如需将官方权重转为体积减半的真 `@F16@` 格式并上传至远端 Cloudflare R2：

```bash
# 打包主网与人类棋风网（单网由 ~94 MB 压至 ~47 MB）
pnpm pack:f16 ./kata1-b18c384nbt.bin.gz ./kata1-b18c384nbt.f16.bin.gz
pnpm pack:f16 ./b18c384nbt-humanv0.bin.gz ./b18c384nbt-humanv0.f16.bin.gz

# 上传覆盖远端 R2 桶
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

## PWA 图标重新生成

`public/icons/*.png` 已随仓库提交，常规 `pnpm install` 与 `pnpm build` 无需额外依赖。修改 `public/favicon.svg` 后如需重跑 `pnpm run generate:pwa-icons`，请先安装 `rsvg-convert`（`brew install librsvg` 或 `sudo apt install librsvg2-bin`）。
