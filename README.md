# Go Coach · 19路围棋智能陪练与复盘工作台

面向少儿学棋与进阶复盘的 **19×19 纯前端 KataGo `b18` 本地推理 + Cloudflare Durable Objects 有状态 AI 老师** 工作台。

完整架构与技术方案详见 [`docs/PLAN.md`](./docs/PLAN.md)。

## 核心特性

- **19×19 满血本地 KataGo `b18` 引擎**：基于 WebGPU / 多线程 WASM 运行 [`kata1-b18c384nbt`](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz) 与 [`b18c384nbt-humanv0`](https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz)，首次加载写入浏览器 OPFS / IndexedDB 永久缓存。
- **标准级段位双向自适应升降（20级 → 6段）**：拟合对应级段位真人行棋习惯，胜局晋级、连败平滑降级保护信心，支持平板二次点按准星防误触与紧气预警。
- **零幻觉棋理提取 + 云端 `gpt-6-luna` 老师**：本地 4 路搜索对比（`before`/`after`/`threat`/`baseline`）毫秒级生成 `MoveFactSheet`，通过 Cloudflare SQLite Durable Object 调用 OpenAI `/v1/responses`（恒定静态前缀命中 90% 提示词缓存折扣），支持动态摆图高亮、隐藏答案错手重练、一键中文语音朗读与“如果我走 C5 呢？”实时分支推演。
- **双模式拍照识谱转 SGF**：四角单应性透视矫正切分 361 格 + 局部环形对比度识别 + 黑底白字反色增强，支持实拍棋盘摆子局面与书本带手数印刷棋谱导入复盘。

## 本地开发与启动

1. 安装依赖：
   ```bash
   pnpm install
   ```
2. 配置本地 Worker 环境变量（创建 `.dev.vars`）：
   ```ini
   OPENAI_API_KEY=sk-...
   # 可选：家庭访问口令与自定义模型
   FAMILY_PASSCODE=
   OPENAI_MODEL_FAST=gpt-6-luna
   OPENAI_MODEL_DEEP=gpt-6-luna
   ```
3. 启动本地 Cloudflare Worker (Durable Object SQLite) 与前端服务：
   ```bash
   # 终端 1：启动边缘后端 (端口 8787)
   pnpm dev:worker

   # 终端 2：启动前端界面 (端口 5173)
   pnpm dev
   ```

## 模型半精度打包与部署上线

将官方 `b18` / `humanv0` 权重打包为体积减半的 `@F16@` 半精度格式并上传至同源 Cloudflare R2：

```bash
pnpm pack:f16 ./kata1-b18c384nbt.bin.gz ./kata1-b18c384nbt.f16.bin.gz
pnpm wrangler r2 object put go-coach-models/kata1-b18c384nbt.f16.bin.gz --file=./kata1-b18c384nbt.f16.bin.gz

pnpm deploy
```
