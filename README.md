# 弈灵 (Sai · Go Coach) · 19路围棋智能陪练与复盘工作台

面向少儿学棋与进阶复盘的 **19×19 纯前端 KataGo `b18` 本地推理 + Cloudflare Durable Objects 有状态 AI 老师** 工作台。

完整架构与技术方案详见 [`docs/PLAN.md`](./docs/PLAN.md)。

## 核心特性

- **19×19 满血本地 KataGo `b18` 引擎**：基于 WebGPU / 多线程 WASM 运行 [`kata1-b18c384nbt`](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz) 与 [`b18c384nbt-humanv0`](https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz)，首次加载写入浏览器 OPFS / IndexedDB 永久缓存。
- **国内少儿标准级段位校准（25级 → 1级 → 6段）**：针对 `25级~10级` 拟合少儿启蒙贴身吃子与打吃漏看率，`9级~6段` 衔接 `humanv0` 真人棋风网与 MCTS 搜索，支持胜局晋级、连败平滑降级保护信心。
- **零幻觉棋理提取 + 云端双引擎有状态教练**：本地 4 路搜索对比（`before`/`after`/`threat`/`baseline`）毫秒级生成 `MoveFactSheet`，服务端通过环境变量无缝切换 **Google Gemini**（默认 `gemini-4-hydrogen`）或 **OpenAI**（默认 `gpt-6-luna`），前端零感知，支持动态摆图高亮、错手重练、中文语音朗读与实时分支推演。
- **双模式拍照识谱转 SGF**：四角单应性透视矫正切分 361 格 + 局部环形对比度识别 + 黑底白字反色增强，支持实拍棋盘摆子局面与书本带手数印刷棋谱导入复盘。

## 本地开发与启动

1. 安装依赖：
   ```bash
   pnpm install
   ```
2. 配置本地 Worker 环境变量（创建 `.dev.vars`，纯服务端环境变量控制大模型通道）：
   ```ini
   # 可选：auto（默认，配置了 GEMINI_API_KEY 时优先走 Gemini）| gemini | openai
   LLM_PROVIDER=gemini

   # 方式 A：使用 Google Gemini API Key（亦兼容 GOOGLE_API_KEY）
   GEMINI_API_KEY=AIzaSy...
   GEMINI_MODEL_FAST=gemini-4-hydrogen
   GEMINI_MODEL_DEEP=gemini-4-hydrogen

   # 方式 B：使用 OpenAI API Key
   # OPENAI_API_KEY=sk-...
   # OPENAI_MODEL_FAST=gpt-6-luna
   # OPENAI_MODEL_DEEP=gpt-6-luna

   # 可选：家庭访问口令
   FAMILY_PASSCODE=
   ```
3. 启动本地 Cloudflare Worker（自动识别本机 `http_proxy` / `https_proxy` / 系统代理桥接 Gemini 与 OpenAI 出站流量）：
   ```bash
   # 终端 1：启动边缘后端 + 静态页面 (端口 8787)
   pnpm dev:worker

   # 可选终端 2：前端 HMR 热更新开发服务 (端口 5173)
   pnpm dev
   ```

## 模型半精度打包与部署上线

将官方 `b18` / `humanv0` 权重打包为体积减半的 `@F16@` 半精度格式并上传至同源 Cloudflare R2：

```bash
pnpm pack:f16 ./kata1-b18c384nbt.bin.gz ./kata1-b18c384nbt.f16.bin.gz
pnpm wrangler r2 object put go-coach-models/kata1-b18c384nbt.f16.bin.gz --file=./kata1-b18c384nbt.f16.bin.gz

pnpm deploy
```

## PWA 图标重新生成

`public/icons/*.png` 已随仓库提交，常规 `pnpm install` 与 `pnpm build` 无需额外系统依赖。若修改了 `public/favicon.svg` 并需要重跑 `pnpm run generate:pwa-icons`，请先安装 `rsvg-convert`（`brew install librsvg` 或 `sudo apt install librsvg2-bin`）。
