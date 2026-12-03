# Go Coach（19 路围棋 AI 陪练与复盘工作台）架构与实施方案

## 1. 项目目标与产品定位

本项目旨在构建一款面向少儿学棋与进阶复盘的 **19×19 围棋陪练 Web 应用**（兼顾 iPad Safari 触屏体验与桌面浏览器），解决现有开源工具“专业指标过多、缺乏通俗中文棋理解说、无法随棋力自适应升降级、纸质棋谱难以数字化复盘”的痛点。

### 核心设计原则
- **专注 19×19 标准棋盘**：全链路（棋盘规则、SVG 渲染、KataGo 张量尺寸、区域划分、拍照网格切分）统一围绕 19 路标准棋盘构建，消除多尺寸兼容分支负担。
- **极简少儿友好交互 + 中文语音播报**：遵循极简无干扰的界面设计，主视图聚焦“棋盘 + 教练对话卡片 + 极简操作栏（落子确认/悔棋/提示/停一手）”，采用标准围棋级段位展示（`20级 → 1级 → 1段 → 6段`），并内置一键中文语音朗读开关（优先使用浏览器原生 Web Speech API，预留云端 TTS 扩展口）。
- **算力归本地，语言归大模型，状态归边缘云**：
  - **算路与规则 100% 本地确定性计算**：浏览器端通过 WebGPU / WASM 运行 KataGo `b18` 引擎与几何棋理提取器，杜绝大模型裸算围棋产生的死活与目数幻觉。
  - **云端有状态 Coach Agent**：基于 [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)（内置 SQLite）托管对局会话、段位进度与 OpenAI Responses API 流式对话，天然支持家庭多端（Mac / iPad）实时同步与锁屏断线恢复（Resume）。
  - **几何切分 + 端侧小模型拍谱导入**：前端单应性透视变换切出 361 个交叉点，结合 [`@paddleocr/paddleocr-js`](https://github.com/paddlepaddle/paddleocr/blob/main/docs/version3.x/inference_deployment/cross_platform/browser.en.md) 实现静态摆子图与印刷手数棋谱转 SGF。

---

## 2. 上游开源方案借鉴与合规边界

项目根目录采用 `GPL-3.0` 协议，可合法复用并整合以下开源项目的核心算法（保留原始版权声明与 `THIRD_PARTY_NOTICES`）：

| 参考来源 | 开源协议 | 吸收复用的核心能力 | 本项目改造与取舍 |
| :--- | :--- | :--- | :--- |
| **[Sir-Teo/web-katrain](https://github.com/Sir-Teo/web-katrain)** | MIT | 浏览器端 KataGo v8–v16 推理器、WebGPU/WASM 后端回退、[`b18c384nbt` 主力网络](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz) 与 [`b18c384nbt-humanv0` 人类棋风网络](https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz)（`humanSLProfile` 192 维段位元数据通道）、四角透视单应性变换数学工具 | 剔除其仅够冒烟测试的 `b6c96` 小网络，舍弃面向成人的 50+ 复杂分析面板与只升不降的旧天梯逻辑，仅抽取纯净引擎 Worker 与模型解析层 |
| **[KilledByAPixel/GoYomi](https://github.com/KilledByAPixel/GoYomi)** | GPL-3.0 | 4 路对比搜索机制（`before` / `after` / `threat` 虚拟脱先威胁 / `baseline` 虚拟脱先价值）、棋形与战术事实提取（`explain.js` + `ladder.js`）、`@F16@` 半精度模型权重打包工具、按水平过滤关键失误（`keyMoments`）与错手重练遮罩 | 将原本写死 `N = 9` 的一维加边棋盘、坐标、星位、九宫格区域映射全面升级至 `N = 19`；用 OpenAI Coach Agent 替代固定英文模板拼接 |
| **[geekhuashan/go-coach](https://github.com/geekhuashan/go-coach)** | 开源参考 | 少儿中文陪练场景交互理念、家庭口令轻量鉴权思路 | 不采用本地 Python 服务端依赖，改为纯浏览器 WebGPU + Cloudflare 边缘无服务器架构 |

---

## 3. 系统总体架构

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                        客户端浏览器 (iPad Safari / Desktop)                  │
│                                                                             │
│  ┌──────────────────────┐    ┌────────────────────────┐   ┌──────────────┐  │
│  │  19×19 SVG 交互棋盘   │    │ 教练对话/语音朗读/重练卡 │   │ 拍照识谱校准台 │  │
│  │ (落子/摆图演示/气数提示)│    │ (流式气泡/点击跳回手数)  │   │ (四角对齐/修正)│  │
│  └──────────┬───────────┘    └───────────┬────────────┘   └──────┬───────┘  │
│             │                            │                       │          │
│  ┌──────────▼────────────────────────────▼───────────┐   ┌───────▼───────┐  │
│  │         本地棋局树与棋理事实提取层 (19×19)          │   │ 拍谱识别 Worker│  │
│  │  • 一维加边快速棋盘 + 征子/枷吃推演 + 区域归属对比    │   │ Homography 切格│  │
│  │  • 产出紧凑 MoveFactSheet JSON (~150 tokens/手)    │   │ + 黑子反色增强  │  │
│  └──────────┬────────────────────────────▲───────────┘   │ + PaddleOCR.js│  │
│             │                            │               └───────────────┘  │
│  ┌──────────▼────────────────────────────┴───────────┐                      │
│  │        KataGo WebGPU / WASM 推理 Worker           │                      │
│  │  • OPFS / IndexedDB 永久缓存 FP16 b18 + humanv0    │                      │
│  │  • 显存自适应双网/单网挂载 + 教练后台 4 路对比搜索   │                      │
│  └───────────────────────────────────────────────────┘                      │
└─────────────────────────────────────▲───────────────────────────────────────┘
                                      │ WebSocket + HTTPS (家庭口令鉴权)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│         Cloudflare Workers + R2 + Durable Objects (SQLite 免费层)            │
│                                                                             │
│  • 静态资源与 R2 模型分发：托管前端 PWA 与 FP16 压缩 b18/humanv0 权重（同源免 CORS）│
│  • 隔离响应头：注入 COOP/COEP 头支持多线程 WASM 兜底                            │
│  • Auth 中间件：校验家庭访问口令（Family Passcode），保护云端 API Key            │
│  • GameCoachDO (每盘棋/每个账号绑定的 Durable Object 实例 + 内置 SQLite)：      │
│      1. 持久化存储：棋谱 SGF 树、标准段位等级 (20级~6段)、错题统计、完整对话流    │
│      2. Coach Agent 状态机：环境变量可配模型，默认 `gpt-6-luna` 按场景切推理强度  │
│      3. 双向工具桥：向浏览器下发 `analyze_variation` / `demonstrate_on_board` │
│      4. 断线续跑 (Resume)：客户端锁屏期间继续接收完 OpenAI SSE 流并落盘 SQLite   │
└─────────────────────────────────────┬───────────────────────────────────────┘
                                      │ HTTPS SSE (/v1/responses)
                                      ▼
            OpenAI Responses API (`gpt-6-luna` / 环境变量可切换 `gpt-6-sol`)
```

### Cloudflare 运行时成本与性能边界验证
- **零成本运行**：基于 [Cloudflare Workers 与 R2 定价](https://developers.cloudflare.com/workers/platform/pricing/) 及 [Durable Objects 免费配额](https://developers.cloudflare.com/durable-objects/platform/pricing/)，免费层每日提供 100,000 次请求、500 万行 SQLite 读取、100,000 行写入、5 GB SQLite 存储以及 10 GB R2 对象存储（模型分发零出站带宽费）。
- **严守 10ms CPU 红线**：根据 [Cloudflare Workers 运行时限制](https://developers.cloudflare.com/workers/platform/limits/) 与 [Durable Objects 限制](https://developers.cloudflare.com/durable-objects/platform/limits/)，免费层单次调用限制 10ms CPU 计算时间，但等待上游 OpenAI 响应及 SSE 流式转发的挂钟时间（Wall Time）不计入 CPU 时间且无硬上限。因此服务端**绝不运行围棋搜索或大图解码**，仅执行轻量 SQLite 读写、Prompt 组装与流透传（单次 CPU < 3ms）。

---

## 4. 核心模块详细设计

### 4.1 19 路围棋引擎与标准级段位升降级陪练
1. **弃用低阶测试小网，全量直上 `b18` + R2 同源分发 + OPFS 永久缓存**：
   - **彻底剔除 `g170-b6c96` 小网络**：早期 6 残差块小测试网在 19 路上不仅棋力不足，且缺少 v10+ 不确定性加权，单点领地归属（`ownership`）在不同对称视角下的偏差最高达 `0.25`，用于死活判断和复盘打分会误导学棋。
   - **Cloudflare R2 同源托管 + FP16 半精度压缩**：将 [`kata1-b18c384nbt` 主力网络](https://media.katagotraining.org/uploaded/networks/models/kata1/kata1-b18c384nbt-s9996604416-d4316597426.bin.gz)（负责精准胜率、目差、领地归属与教练复盘推演）与 [`b18c384nbt-humanv0` 人类棋风网络](https://github.com/lightvector/KataGo/releases/download/v1.15.0/b18c384nbt-humanv0.bin.gz)（负责拟真段位落子）离线打包为 `@F16@` 半精度格式（单模型体积由 ~96MB 压缩至 ~48MB），托管至同域名 [Cloudflare R2](https://developers.cloudflare.com/workers/platform/pricing/)，彻底解决官方 GitHub Releases 缺少 CORS 响应头导致浏览器跨域拉取失败的问题。
   - **首次明示进度条 + 本地秒开 + 显存自适应**：首次打开展示清晰的“正在准备围棋老师引擎”下载进度条并写入浏览器 OPFS / IndexedDB，后续访问毫秒级本地直读；同时按设备内存自动分级——大内存设备（Mac / M 系列芯片 iPad）同时挂载 `b18 + humanv0` 双网，小内存旧款 iPad 默认单载 `b18`（复盘算路保持职业级精度，对弈自动切换为单网校准段位温度采样）。
2. **19 路标准级段位阶梯（`20级` → `1级` → `1段` → `6段`）**：
   - 界面统一采用标准中文级段位命名，双网模式下直接映射至 `humanSLProfile`（`rank_20k` 至 `rank_6d`）采样生成对应级段位人类棋手的真实习惯走法（单网低内存模式回退至 KaTrain 校准段位采样策略）。
   - **双向平滑升降级**：记录最近对局表现与净胜局分（赢棋升 1 级、连输自动降 1 级，支持让子辅助过渡），自动匹配当前真实的舒适挑战区间（Flow Zone）。
3. **iPad 触屏防误触与性能优化**：
   - 19 路棋盘在平板端采用**“落子预览十字准星 + 二次点按确认”**开关，防止手指遮挡交叉点误触。
   - WebGPU 优先（iPadOS 26+ Safari 及现代桌面浏览器），自动降级至多线程 WASM / WebGL，搜索队列按优先级调度（AI 应手 > 当前步评估 > 虚拟脱先威胁分析）。

### 4.2 19 路棋理事实提取器（Local Fact Extractor）
移植并扩展 [GoYomi](https://github.com/KilledByAPixel/GoYomi) 的因果推理层至 19×19 棋盘，在调用大模型前于本地毫秒级生成确定性的 `MoveFactSheet`：
- **19 路九大语义区域映射**：将 `0..18` 坐标划分为四角（左上/右上/左下/右下星小目区，线高 `0..5`）、四边（上/下/左/右边，线高 `0..5` 的中段）与中腹（`6..12` 中心区），准确识别大场、急所、高低配合与一二线过早爬行。
- **静态与战术事实（`boardFacts` + `ladder`）**：提子、打劫、救子、打吃、双打吃、征子（Ladder）成立与否、枷吃（Net）、冲断候选、空三角（Empty Triangle）、愚形粘（虎口/双已连通处补棋）、自撞一气/二气、填自方眼位。
- **4 路搜索对比事实（`lookAhead` / `threat` / `purpose` / `answer`）**：
  - `after` vs `before`：精确胜率浮动、目差损失（`ptLoss`）、主变化图 `PV`、是否送吃或导致原本活棋死亡（`losesStones`）。
  - `threat`（对手虚拟 Pass）：本手棋产生了什么后续严厉手段，对手主选应手是否被迫局部应棋（判断**先手 Sente** vs **后手 Gote**）。
  - `baseline`（己方虚拟 Pass）：本手棋在哪个区域净增了多少目领地（围空 / 护空 / 破空 / 双方必争要点），或是否在攻击早已死透的废子（`deadTarget`）。
- **错手重练（Drill Mistakes）与赛后三大关键手（`keyMoments`）**：
  - 结合当前级位对应的策略先验阈值（`prior`），从全盘失误中筛选出**“目数损失大、且该水平本来有机会看出来”**的前 3 个关键转折点，支持隐藏答案在原局面重试。

### 4.3 云端 Coach Agent、模型配置与 Prompt Caching 架构
在 Cloudflare Durable Object（`GameCoachDO`）中实现有状态 Agent 运行时，统一对接 **OpenAI `/v1/responses`（Responses API）**：

1. **环境变量可切换模型 + 默认 `gpt-6-luna` 动态推理强度**：
   - 通过 Worker 环境变量 `OPENAI_MODEL_FAST`、`OPENAI_MODEL_DEEP`、`OPENAI_BASE_URL` 控制模型选型，无需改代码即可在 [`gpt-6-luna` 与 `gpt-6-sol`](https://openai.com/zh-Hans-CN/index/introducing-gpt-6-sol-and-luna/) 等模型间切换。
   - 默认主力采用 **`gpt-6-luna`**（标准输入 $0.10/M、缓存命中输入享 90% 折扣低至 $0.01/M、输出 $0.50/M），并利用 [GPT-6 动态调整推理强度与工具开关不破坏缓存](https://openai.com/zh-Hans-CN/index/introducing-gpt-6-sol-and-luna/) 的特性：
     - **对局单手即时点评**：设置 `reasoning: { effort: "low" }`，保证首字亚秒级响应。
     - **赛后三大关键手复盘与多步追问**：切换至 `reasoning: { effort: "medium" }` 或 `"high"`（或由 `OPENAI_MODEL_DEEP` 路由至 `gpt-6-sol`），深入串联前后因果与全局得失。
   - 注：[`gpt-6-luna` 在旧版 Chat Completions 接口下开启推理档位时无法调用工具，必须通过 Responses API 调用](https://felo.ai/zh-Hans/tools/gpt-6-luna) 以同时支持多档推理强度与客户端工具调用。

2. **严格命中缓存的三段式消息结构**（遵循 [OpenAI Prompt Caching 指南](https://developers.openai.com/api/docs/guides/prompt-caching) 与 [Prompt Caching 201 规范](https://developers.openai.com/cookbook/examples/prompt_caching_201)）：
   - **段 1：全局静态前缀（>1,024 tokens，跨局 100% 恒定）**
     包含少儿围棋老师人设、分级段位沟通准则（20k–10k 重气与吃子、9k–2k 重棋形/先手/大场、1k–6d 重厚薄与全局转换）、围棋术语规范、Few-shot 教学示例以及固定的 `tools` 定义。请求附带 `prompt_cache_key: "go-coach:${gameId}"` 提升路由缓存命中率。
   - **段 2：只追加对话与工具轨迹（Append-only History）**
     按时间顺序只追加本局的用户提问、客户端工具返回摘要与老师回复；即使在棋盘上悔棋或跳回第 35 手提问，也**绝不修改或删除早期消息**，而是在末尾追加带 `[切换至第 35 手分支]` 上下文的新消息（与 [OpenAI 会话状态管理](https://developers.openai.com/api/docs/guides/conversation-state) 最佳实践一致）。
   - **段 3：尾部当轮动态载荷（Latest Turn Context）**
     仅在最新一条 `user` 消息中注入当前节点的 `MoveFactSheet` JSON（约 120–200 tokens）与触发意图（单手自动点评 / 赛后三关键手总结 / 自由追问）。

3. **客户端协同工具集（Client-Side Tools via WebSocket）**：
   - `analyze_variation({ fromNodeId, moves })`：追问“如果我走 C5 冲呢？”时，Durable Object 通过 WebSocket 通知浏览器调用本地 KataGo 跑 150 visits 并生成 `MoveFactSheet`，几百毫秒内将真实推演数据回传给 Agent 继续生成讲解。
   - `demonstrate_on_board({ moves, highlights, clearAfterMs })`：老师讲解时同步驱动前端棋盘自动摆出 3–5 步变化图并用红/绿圆圈标出要点，配合中文语音播报（TTS）实现“边摆棋边听讲”。

4. **SQLite 表结构（`GameCoachDO`）**：
   - `games`：`id, title, sgf, player_color, ai_rank, result, key_moments_json, created_at, updated_at`
   - `messages`：`id, game_id, node_id, move_num, role, content, tool_calls_json, status ('streaming' | 'waiting_client_tool' | 'done' | 'error'), created_at`
   - `player_profile`：`current_kyu, wins, losses, streak, mistake_tags_stats_json`（追踪常犯毛病，如“空三角”“随手打吃”“漏看征子”）

### 4.4 拍照识谱转 SGF 模块（双模式）
结合前端 Canvas 几何变换与百度飞桨轻量 OCR（[PaddleOCR](https://github.com/PADDLEPADDLE/PADDLEOCR)）实现两类导入：

| 模式 | 适用图像 | 处理流水线 |
| :--- | :--- | :--- |
| **模式 A：实体棋盘 / 屏幕摆子局面** | 无手数编号的实拍棋盘或截图 | 1. 拖拽四角控点对齐棋盘外框，计算单应性透视矩阵（Homography）拉正图像；<br>2. 采样 361 个交叉点局部环形对比度与色彩特征，区分黑子/白子/空点；<br>3. 半透明原图垫底，支持手指涂抹增删修正错子，一键生成带 `AB`/`AW` 的局面 SGF。 |
| **模式 B：书本 / 打印带手数棋谱** | 棋子上印有 `1~200+` 数字的棋书照片 | 1. 同样先用四角透视变换精确切出 361 个固定坐标交叉点（物理杜绝大模型数错行列）；<br>2. 筛出有棋子的切片，对**黑子中心区域执行反色（Invert）+ 自适应二值化**，将棘手的“黑底白字”统一转化为“白底黑字”；<br>3. 送入浏览器本地 Worker 中的 [`@paddleocr/paddleocr-js`](https://github.com/paddlepaddle/paddleocr/blob/main/docs/version3.x/inference_deployment/cross_platform/browser.en.md)（PP-OCRv5 识别模型）读取每个交叉点的手数编号，并同步识别谱图底部的“某手同某处”附注（可选配置回退至 [百度星河社区 PaddleOCR-VL](https://aistudio.baidu.com/blog/detail/733873807847109) / [PaddleOCR-VL-1.8](https://arxiv.org/html/2612.04209) 或 OpenAI Vision API 校验模糊数字）；<br>4. 本地 19 路规则引擎按 `1→N` 顺序试下校验合法性与黑白交替，高亮缺失/冲突手供用户点选确认后生成完整逐手 SGF。 |

---

## 5. 仓库目录结构规划

采用清晰的单仓结构，前后端共享 TypeScript 协议类型，一条 `wrangler dev` 命令即可本地联调：

```text
go-coach/
├── docs/
│   └── PLAN.md                  # 架构与实施方案文档
├── shared/                      # 前后端共享纯类型与轻量常量（零重计算依赖）
│   ├── protocol.ts              # WebSocket 消息协议、Client Tool 定义
│   └── types.ts                 # MoveFactSheet、标准级段位枚举、对局元数据结构
├── worker/                      # Cloudflare Worker + R2 + Durable Object 后端
│   ├── index.ts                 # 路由入口、R2 模型同源流式下发、口令鉴权、COOP/COEP 头
│   ├── gameCoachDO.ts           # Durable Object：SQLite 会话管理、Resume、WS 协调
│   ├── prompt.ts                # >1024 tokens 静态少儿教练 System Prompt 与 Tool Schema
│   └── openaiResponses.ts       # OpenAI /v1/responses 流式请求、推理强度与缓存封装
├── src/                         # 前端应用 (React 19 + TypeScript + Tailwind CSS v4 + Vite)
│   ├── core/                    # 19×19 纯逻辑核心（零 DOM 依赖，可独立单测）
│   │   ├── board19.ts           # 19×19 加边快速棋盘、Zobrist Hash、中国规则数子
│   │   ├── sgf.ts               # SGF 解析与序列化（完整分支树支持）
│   │   ├── ladder.ts            # 19 路征子与枷吃推演
│   │   ├── explain19.ts         # 19 路棋形、战术、威胁与九大区域事实提取器
│   │   └── rankLadder.ts        # 20级~6段 自适应双向升降级逻辑
│   ├── engine/                  # 浏览器端 KataGo 推理层
│   │   ├── katagoWorker.ts      # WebGPU/WASM FP16 模型加载、Batch 调度与 MCTS 搜索
│   │   ├── modelCache.ts        # OPFS / IndexedDB 模型下载进度与本地持久化
│   │   └── client.ts            # 主线程引擎调用封装（对弈走子 + 教练 4 路分析队列）
│   ├── kifu-ocr/                # 拍照识谱模块
│   │   ├── homography.ts        # 四角透视变换与 361 格图像切片提取
│   │   ├── stoneClassifier.ts   # 黑白空识别与黑底白字反色增强
│   │   └── ocrWorker.ts         # @paddleocr/paddleocr-js 手数与谱注识别流水线
│   ├── components/              # 极简中文 UI 组件
│   │   ├── Board19Svg.tsx       # 19 路木纹 SVG 棋盘（支持放大防误触、摆图演示、气数）
│   │   ├── CoachPanel.tsx       # 教练流式对话、中文语音播报开关、错手重试、赛后 3 关键手卡片
│   │   ├── RankBadge.tsx        # 标准级段位徽章（20级~6段）与升降级动效
│   │   ├── PhotoImportModal.tsx # 拍棋盘/拍棋书四角对齐与校对弹窗
│   │   └── SettingsDialog.tsx   # 家庭口令 / 语音播报 / 模型缓存管理 / 防误触设置
│   └── hooks/
│       ├── useCoachSession.ts   # WebSocket 自动重连、离线缓存与 Client Tool 执行器
│       └── useSpeechSynthesis.ts# 浏览器 Web Speech 中文语音朗读封装（预留云端 TTS 扩展）
├── scripts/
│   └── packModelFp16.ts         # 将官方 b18 / humanv0 权重离线转为 @F16@ 半精度包并上传 R2
├── public/                      # PWA 清单、图标与静态资源
├── test/                        # Vitest 单元测试（棋盘规则、19 路事实提取、SGF、识谱几何）
├── package.json
├── vite.config.ts
└── wrangler.jsonc               # Cloudflare Workers + R2 模型桶 + Durable Objects SQLite 配置
```

---

## 6. 分阶段交付里程碑（Milestones）

### Milestone 1：工程底座与 19 路本地 KataGo `b18` 对弈闭环
- 初始化 Vite + React 19 + TypeScript + Tailwind CSS v4 + Cloudflare Wrangler（配置 R2 模型绑定、`GameCoachDO` SQLite 与 `COOP/COEP` 响应头）。
- 实现 `core/board19.ts`、`core/sgf.ts`、`core/ladder.ts` 与 `Board19Svg.tsx`（含 iPad 触屏二段落子防误触、星位、坐标、提子与气数可选提示）。
- 实现 `scripts/packModelFp16.ts` 与浏览器 WebGPU / WASM KataGo Worker，跑通首次加载进度条、OPFS / IndexedDB 永久缓存以及显存自适应挂载 `b18c384nbt` + `b18c384nbt-humanv0`。
- 实现标准级段位（`20级 ~ 6段`）自适应对弈与胜负自动升降级闭环，补齐核心单元测试。

### Milestone 2：19 路棋理提取器 + 云端 Durable Object Coach Agent + 语音播报
- 完成 `core/explain19.ts`：跑通 4 路对比搜索（`before`/`after`/`threat`/`baseline`）、九大区域价值判断、错手分级与赛后 `keyMoments` 挑错。
- 实现 `worker/gameCoachDO.ts`、`worker/openaiResponses.ts` 与 `worker/prompt.ts`：对接 OpenAI `/v1/responses` 接口（默认 `gpt-6-luna`，支持环境变量切换模型与动态调节 `reasoning.effort`），完成 SQLite 会话持久化、家庭口令校验、>1,024 tokens 静态前缀缓存与断线 Resume。
- 打通 WebSocket 双向工具调用（`analyze_variation` 本地试下推演 + `demonstrate_on_board` 棋盘动态摆图高亮）、前端 `CoachPanel.tsx`（含隐藏答案重练交互）以及 `useSpeechSynthesis.ts` 中文评语一键朗读。

### Milestone 3：拍照识谱转 SGF（静态摆子 + 印刷手数谱）
- 实现 `PhotoImportModal.tsx` 与 `kifu-ocr/homography.ts`：支持手机/iPad 相机拍照或选图、四角控点透视对齐与半透明底图手动涂抹校对，率先跑通模式 A（实体棋盘静态局面导入）。
- 集成 [`@paddleocr/paddleocr-js`](https://github.com/paddlepaddle/paddleocr/blob/main/docs/version3.x/inference_deployment/cross_platform/browser.en.md) Worker 与黑子反色增强流水线，结合 19 路规则引擎按序试下校验与冲突高亮修复，打通模式 B（印刷带手数棋谱转完整对局 SGF 逐手复盘）。

### Milestone 4：iPad PWA 体验打磨与一键部署上线
- 完善 PWA 离线缓存策略（应用外壳与已下载 KataGo/OCR 模型本地常驻）、学情错题统计面板与音效反馈。
- 验证 `wrangler deploy` 部署至 Cloudflare 免费层的 CPU 耗时（确保单次请求 < 3ms）与多设备实时同步体验。
