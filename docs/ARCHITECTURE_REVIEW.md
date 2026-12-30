# 弈境（go-coach）架构与可维护性评估报告

> 基线：`origin/main` @ `8eb13cf`，审查分支 `refactor/architecture-review`（未改动代码）
> 方法：5 个领域并行深读源码（状态编排 / UI 组件 / 引擎 / 领域核心 / 后端与工程化）+ 主审对高优先级结论逐条回源核实。标 ✅ 表示主审已亲自看过代码确认；未标的是从代码路径推出来的，修之前建议先复现一次。

---

## 1. 结论速览

**总体判断**：底层算法和领域能力扎实（规则引擎、KataGo 浏览器推理、张量管理、资源白名单都做得不错），**问题主要集中在编排层和 UI 层**：
1. `App.tsx` 和 3 个「函数集合式」hook 构成了一个分散的上帝对象；
2. 「当前对局」被拆成多份事实来源，又没有统一的对局代际（epoch），异步结果会**串到新开的对局里**；
3. 规则判定和中文文案缠在一起，下游代码反过来解析自己生成的中文；
4. 质量闸门缺位：没有 CI、没有 lint，测试里手写了 React 内部 dispatcher。

| 维度 | 评分 (1-5) | 一句话 |
|---|---|---|
| 领域核心（规则 / SGF / 解释） | 3.5 | 纯函数多、测试好；但文案和判定耦合、presentation 与 overlay 大段复制 |
| 引擎层 | 3.5 | 张量管理好；`mcts19` 混了 10 类职责，1~2 段惩罚是死代码，缓存不能自愈 |
| 状态编排（App + hooks） | **1.5** | 41 个 state、30 个 ref、9 座 ref 桥、hook 最多 65 个入参，多处跨局竞态 |
| UI 组件 | 2 | 两个 2000+ 行的组件，150 个 props，零 `memo`，流式输出时整盘重绘 |
| 后端 Worker / DO | 3 | 白名单代理稳；档案模型有缺陷、`pendingTool` 只存内存、默认放行 |
| 工程化与测试 | 2 | 148 个用例全绿，但没有 CI 和 lint，测试脆弱，tfjs 被打进主包 |

```mermaid
flowchart TD
  App["App.tsx 1905 行 / 41 state / 30 ref"]
  App --> S[useCoachSession]
  App --> SC[useScoringAndJudgment]
  App --> P[usePresentationSlides]
  App --> C["useCoachActions (34 入参, 0 state)"]
  App --> D[useDrillSession]
  App --> G["useGamePlayActions (65 入参)"]
  App --> N["useWorkbenchNavigation (57 入参, 0 state)"]
  S --> SC --> P --> C --> D --> G --> N
  C -. "9 座 ref 桥打断循环" .-> P
  App --> GTV["GameTableView 150 props"]
  GTV --> B["Board19Svg 2609 行"]
  G --> M["engine/mcts19 (值导入)"]
  M --> TF["katagoTfNet → @tensorflow/tfjs 进主线程包"]
  core["core/workbenchHelpers"] -. 反向依赖 .-> GTV
```

### 关键指标

| 指标 | 数值 |
|---|---|
| 业务 TS/TSX（不含锁文件和字体 CSS） | 约 4.5 万行 |
| 超过 1000 行的文件 | `Board19Svg` 2609、`GameTableView` 2204、`App` 1905、`mcts19` 1632、`explain19` 1387、`useGamePlayActions` 1171、`useDrillSession` 1071 |
| `React.memo` 使用次数 | 0 |
| `any` / `as unknown as` | 3 / 5（主要在 `ocrPipeline.ts`、`gameCoachDO.ts`） |
| CI / Lint / Formatter | 都没有 |
| 测试 | 24 个文件、148 个用例全绿；后端 DO 和路由零测试 |
| 主线程首包 | `index-*.js` 1.57 MB（含 tfjs-core 和 webgl 后端） |

---

## 2. 实锤缺陷（建议优先修，大多是小改动）

| # | 严重度 | 问题 | 证据 |
|---|---|---|---|
| D1 | 高 | **档案数据模型错误**：每局一个 DO，DO 里却存「全局」档案；`profile_updated` 回来后会覆盖客户端已经算好的全局胜负和连败，「连败 2 局降级」永远触发不了；升降级逻辑在前后端各写一份 | ✅ [worker/index.ts:410](../worker/index.ts#L410)、[worker/gameCoachDO.ts:332](../worker/gameCoachDO.ts#L332)、[src/hooks/useCoachSession.ts:179](../src/hooks/useCoachSession.ts#L179)、[src/hooks/useScoringAndJudgment.ts:248](../src/hooks/useScoringAndJudgment.ts#L248) |
| D2 | 高 | **跨局写入**：`handlePass` 在 await 之后执行结算，读的是 `treeRef.current`（可能已经换成新局），用的却是闭包里旧的 `gameId`，结果把新局 SGF 写进旧局快照；`evaluateMoveNode`、整盘复盘、`askCoach` 同样没有过期丢弃 | ✅ [src/hooks/useGamePlayActions.ts:500-522](../src/hooks/useGamePlayActions.ts#L500-L522)、[src/hooks/useCoachActions.ts:244-292](../src/hooks/useCoachActions.ts#L244-L292) |
| D3 | 高 | **1~2 段亏损惩罚是死代码**：`visits=1` 时 `toAnalysis` 走兜底分支，12 个候选点全部填同一个 `rootLead`，所以 `loss≡0`、`penalty≡1`，1~2 段实际只是 humanv0 采样，主网价值完全没参与 | ✅ [src/engine/mcts19.ts:680-695](../src/engine/mcts19.ts#L680-L695)、[src/engine/mcts19.ts:1073-1086](../src/engine/mcts19.ts#L1073-L1086)、[src/core/rankLadder.ts:31](../src/core/rankLadder.ts#L31) |
| D4 | 高 | **胜负靠解析中文标题**：认输时 `score` 为 null，于是用 `headlineZh.startsWith('黑')` 或 `includes('恭喜')` 推断胜方，改一句文案就可能把胜负判反 | ✅ [src/components/BoardScoringOverlay.tsx:145-157](../src/components/BoardScoringOverlay.tsx#L145-L157) |
| D5 | 中 | **FX 定时器泄漏**：effect 依赖里有 `scoringView`、`activePresentation` 这类每次渲染都是新引用的对象，任何一次重渲染（包括 LLM 每来一个 token）都会清掉 vanish 定时器，消失动画的 DOM 节点不断累积 | ✅ [src/components/Board19Svg.tsx:370-386](../src/components/Board19Svg.tsx#L370-L386) |
| D6 | 中 | **`pendingTool` 只存在内存里**：DO 休眠或被驱逐后，浏览器回传的 `tool_result` 匹配不上，消息永远停在 `waiting_client_tool` 或 `streaming` 状态 | [worker/gameCoachDO.ts:76](../worker/gameCoachDO.ts#L76)、[worker/gameCoachDO.ts:398](../worker/gameCoachDO.ts#L398) |
| D7 | 中 | `readUiMessages` 用 `ORDER BY ASC LIMIT 200`，长局重连后拿到的是**最早**的 200 条，看不到最新消息 | ✅ [worker/gameCoachDO.ts:192](../worker/gameCoachDO.ts#L192) |
| D8 | 中 | `/r2-models/<任意 key>` 不鉴权就能读整个 R2 桶，包括受口令保护的弈客棋谱缓存 | ✅ [worker/index.ts:233-327](../worker/index.ts#L233-L327) |
| D9 | 中 | **删除当前局后有残留**：`handleDeleteSavedGame` 不清 keyMoments、胜率曲线和 factsMap，后续的 `openBoardRoute` 判断「同一局」后跳过重置，被删局的数据显示在新局上 | [src/hooks/useGamePlayActions.ts:1035](../src/hooks/useGamePlayActions.ts#L1035) |
| D10 | 中 | **「能否落子」写了 4 份且互相不一致**：`canHumanPlayNow` 不考虑 drill，`handlePlayPoint` 却放行 drill，「练题 + 点目确认」组合下界面和行为相反 | [src/App.tsx:971](../src/App.tsx#L971)、[src/hooks/useGamePlayActions.ts:403](../src/hooks/useGamePlayActions.ts#L403) |
| D11 | 中 | **模型缓存损坏后无法自愈**：OPFS 写了一半的文件会被当成有效缓存，`maybeGunzipWeights` 没有 try，之后每次启动都失败 | ✅ [src/engine/modelCache.ts:412](../src/engine/modelCache.ts#L412)、[src/engine/modelCache.ts:124-133](../src/engine/modelCache.ts#L124-L133) |
| D12 | 中 | **新局快照孤儿键**：新开局时写入 `sgf-v1:<id>`，但只有满足条件才会进 recent 索引，而清理只淘汰索引里的条目，没下过子的空局键永远留在 localStorage 里 | ✅ [src/hooks/useGamePlayActions.ts:695](../src/hooks/useGamePlayActions.ts#L695)、[src/core/gameRouter.ts:335-340](../src/core/gameRouter.ts#L335-L340) |
| D13 | 低 | `topCoords: [best, ...bestPv.slice(0,1)]`：`bestPv[0]` 本身就是 best，所以离线兜底的可接受点只有一个坐标，重复了一次（共 5 处） | ✅ [src/core/drillSession.ts:158](../src/core/drillSession.ts#L158)、[src/core/explain19.ts:1106](../src/core/explain19.ts#L1106) |
| D14 | 低 | 测试夹具运算符优先级写错：`(p/21)\|0 - 1` 恒为 -1，「星位概率」这组设定从没生效过，对应断言等于没验证 | ✅ [test/core19.test.ts:138](../test/core19.test.ts#L138) |

---

## 3. 分层架构问题

### 3.1 状态编排层（最大的技术债）

- **事实来源分裂**：`render` 期间给 8 个镜像 ref 赋值（[src/App.tsx:289-303](../src/App.tsx#L289-L303)）；`drillState` 有 3 份；`opponentMode` 有 6 处手写 ref；`currentKyu` 有 3 处写入；`aiThinking` 和 `aiInFlightNodeIdRef` 表达同一件事。这些写法和 React 19 并发渲染、React Compiler 都不兼容。
- **hook 按「函数放在哪」切分，而不是按「状态归谁」切分**：`useCoachActions`、`useWorkbenchNavigation` 没有任何 state，全靠接收 App 传来的约 20 个 setter；hook 之间形成 session→…→nav 的固定调用顺序，为了打断循环依赖，又在 App 里搭了 9 座 ref 桥（[src/App.tsx:306-323](../src/App.tsx#L306-L323)）。
- **复制粘贴的横切逻辑**：「切局重置」有 6 份，每份重置的子集都不一样，这正是 D2/D9 的根源；「隐藏结算浮层」完全相同的写法有 5 份；`saveLocalGameSnapshot + buildSnapshotSignature` 组合有 7 处。
- **模式状态是十几个独立 state 的隐式组合**：activeView × setup × drill × scoring × judgment × presentation × tactical × demo × annotate × 4 个弹窗，互斥关系靠每个 handler 手动「清掉别人」来维持。
- **异步保护三套机制并存**（epoch、cancelled 标志、身份比对），却没有统一的对局代际；引擎的 `cancel()` 全仓零调用（✅），过期分析会堵塞 FIFO 队列，导致 AI 应手被延后。
- **派生状态存成了 state**：tacticalOverlay 由 presentation 派生，却要靠 effect 同步；`setTacticalOverlay(null)` 和 `setPresentationState(null)` 加起来约 36 处成对清理。
- **死代码**（✅ 已核实部分）：`hintCoord` 和 `handleHint` 没有调用方，`handleNavigateSidebarPlay` 没人用（也正是它让 nav 依赖 gameActions，凭空多了一条顺序约束），`mobileNavOpen` 的值被丢弃，另有 4 个死 props。
- **setState updater 里有副作用**：在 StrictMode 开发环境下会执行两次（[src/hooks/usePresentationSlides.ts:438-458](../src/hooks/usePresentationSlides.ts#L438-L458)、[src/hooks/useCoachSession.ts:227](../src/hooks/useCoachSession.ts#L227)、[src/components/PhotoImportModal.tsx:160-176](../src/components/PhotoImportModal.tsx#L160-L176)）。
- 做得好、可以当范本的：`usePwa`、`useSpeechSynthesis`、`useCoachSession`（callbacksRef 模式），它们内聚、入参少。

### 3.2 UI 组件层

- **Board19Svg 混了 10 类职责**：渲染、模式仲裁、FX 状态机、坐标投影、手势、键盘、规则推演、标签避让（复制了 3 份）、HTML 浮层、文案。盘面模式仲裁在 Board19Svg 和 GameTableView 里各有一套。
- **GameTableView 有 150 个 props**（79 个回调 + 71 个数据），其中约 35 个只是透传给 CoachPanel 或 Board19Svg，4 个完全没用到。
- **渲染性能**：全仓零 `memo`；流式输出时每个 token 都会触发 App→Table→Board 整树协调（4 次 `POINTS.map`、76 个坐标文本）；传给棋盘的 props 有大量内联对象和箭头函数，即使加了 memo 也会失效；`pointermove` 每次读 4 次 `getBoundingClientRect`。
- **样式体系**：562 处 `[var(--go-*)]` 任意值，没有用 `@theme` 注册成令牌；Board19Svg 里有 136 个 hex 色值、7 处 `isNight ?` 三元，违反 DESIGN.md §1；黑白子径向渐变复制了 6-7 份。Tailwind 走 CLI，只在 predev 时生成一次，**dev 期间新写的 class 不会生效**。
- **触屏与无障碍**：拍照导入拖拽角点时没有 pointer capture，iPad 上会卡住；`createObjectURL` 从不 revoke；教练抽屉没有焦点管理；window 级 Enter 会劫持按钮（焦点在「悔棋」上按 Enter 会直接落子）。

### 3.3 引擎层

- **`mcts19.ts` 里有 10 类职责**：局面重建、形势判断（还含中文文案）、批量评估缓存、PUCT 搜索、入门拟人模型、停一手、认输/点目、按段位选点、整盘扫描、四路快读。合法点 mask 写了 4 份，缓存 key 拼接写了 3 份。
- **tfjs 被打进主线程首包**（✅）：主线程从 `mcts19` 值导入 `estimateDeadStones19` 等函数，而 `mcts19` 又值导入了 `katagoTfNet.maskedPolicySoftmax`，后者依赖 `@tensorflow/tfjs`。这是改动不到 20 行、收益最大的单点优化。
- **协议健壮性**：没有 `worker.onerror`，Worker 一崩溃所有 pending 都会挂起；被取消的请求既不回消息，也不清理 pending；`sendRequest<T>` 的返回类型由调用方自己声明。
- **约 60 个魔法阈值散落各处**，「归属已定」有 0.38、0.48、0.52 三套标准；档位分界在 `rankLadder` 和 `selectBotMoveForKyu19` 里各写一套。
- **资源管理**：模型缓存 key 写死，没有版本失效机制；OPFS 和 Cache API 双写，同一个模型存两份；WebGPU 只有「setBackend 失败」才会回退，建图或 warmUp 失败不回退；上传坏模型会先 dispose 掉旧网，导致原本能用的模型也丢了。
- 做得好的：`tf.tidy` 和 `keptTensors` 的张量生命周期管理没有发现泄漏；evaluator 通过注入，便于测试。

### 3.4 领域核心层

- **core 不纯**：localStorage、history、document、AudioContext 散落在 6 个文件里；`workbenchHelpers` 反向依赖 components 和 engine；`characters` 导入图片资源。
- **判定和文案深度耦合**：`describeImmediateTacticZh` 一边判定一边 push 中文句子；下游用 `includes('陷入被杀危险')` 取回信息，用正则把「己方」替换成「对方」来转换视角，用 `stripStepPrefix` 切掉自己加的前缀。改一个字就可能静默破坏判定，测试也只能断言中文子串。
- **presentation19 和 tacticalOverlay19 大段复制**：`buildSlideFromFactSheet19` 与 `buildTacticalOverlayFromFact19` 几乎逐行相同，drill 版本也一样。统一成「slide → overlay」映射后预计能删约 250 行。
- **知识重复**：坐标正则至少 7 份且彼此不一致；提子计算 3 份；线位计算 3 份；tag→中文映射 6 处；阶段阈值（布局到 50 手还是 34 手）和评级阈值（1.5 还是 1.8）互相矛盾；错题门槛逐字重复了两遍。
- **持久化**：13 个 localStorage 键没有统一登记；版本信息靠一次性标志键（`-v1` 键里存的是 v2 数据）；读取时的校验强度不一致（`mistakeBook` 是好范例，`loadRecentGames` 的类型谓词名不副实）；没有监听 `storage` 事件，多标签页之间会互相覆盖；写入失败被静默吞掉。
- **死代码**：PaddleOCR 分支依赖一个没有安装的包，还用了 `new Function` 和 `any`（✅），在浏览器里永远走不到。

### 3.5 后端与安全

- 未设置 `FAMILY_PASSCODE` 时默认放行（✅ [worker/index.ts:160](../worker/index.ts#L160)），而且没有任何限流，LLM 额度和 Browser Run 可能被刷。
- WS 消息只做了 `JSON.parse as` 类型断言，`question`、`sgf` 没有长度上限，直接拼进 LLM 输入。
- Gemini 和 OpenAI 两条分支的 SSE 读取、工具分发几乎逐行复制，两处都用了 `parsedArgs: any`；模型只调工具、不出文本时，`runModelTurn` 会无限递归。
- `shouldFailoverToBackupProvider` 把 400 也算作切换条件，换 provider 只会掩盖请求体的 bug。
- 缺协议版本号：PWA 缓存的旧前端连到新 Worker 时，没有任何提示。
- 做得好的：资源回源都有白名单并防路径穿越；64MiB tee 上限；密钥放在请求头里；静态 prompt 前缀保持字节级一致以命中缓存，并有测试守护；yike 代理的 SSRF 风险基本可控。

### 3.6 工程化与测试

- 没有 CI，也没有 lint 和格式化工具；`deploy` 不跑测试；README 里写着「CI 拦截」，与事实不符；`--keep-vars` 和 `wrangler.jsonc` 里的 `keep_vars: true` 重复。
- `drillReturnFlow.test.ts` 和 `tacticalOverlay19.test.ts` 直接替换 `React.__CLIENT_INTERNALS…H`，手写了一个 dispatcher，`useEffect` 是空实现。React 小版本升级就可能整体挂掉，而且所有 effect 逻辑都没被测到。
- `hikaruSaiTheme.test.ts` 有 73 处断言 Tailwind 原子类（如 `shadow-[0_0_14px…]`），相当于手写快照，改一点视觉就要改测试。
- `drillReturnFlow.test.ts` 1665 行只有 8 个 `it`；没有覆盖率统计；DO、路由、鉴权零测试。
- `fonts.css` 入库是对的（生成过程要联网，入库保证构建可复现），建议加 `.gitattributes` 把它标记为 `linguist-generated`；`tailwind.generated.css` 已被 gitignore，处理正确。
- 文档有漂移：`docs/PLAN.md` 还写着 OpenAI 优先和 PaddleOCR；`DESIGN.md` 与 `.stitch/DESIGN.md` 两份内容不一致。

---

## 4. 重构路线图（KISS：分阶段，每步都能独立合入，不做大重写）

> 不建议引入 zustand 或 Redux。本质模型是「一个可变的 GameTree 加一个版本号」，`useSyncExternalStore` 足够；有不变式的局部（浮层、模式）用 reducer 加联合类型即可。

| 阶段 | 内容 | 收益 | 风险 | 规模 |
|---|---|---|---|---|
| **P0 质量闸门与实锤 bug** | GitHub Actions（typecheck、test、build）+ Biome + `eslint-plugin-react-hooks`（只开 hooks 规则）；修 D3~D8、D11~D14；`deploy` 前先跑 test | 立刻止血 | 低 | 1~2 天 |
| **P1 首包减重** | 把 `maskedPolicySoftmax` 和形势判断移到不依赖 tf 的模块；Tailwind 换成 `@tailwindcss/vite` | 首屏 JS 约减半，dev 恢复热更新 | 低 | 半天 |
| **P2 对局代际** | 唯一入口 `switchGame()` 加 `gameEpochRef`；所有 await 之后先校验 epoch；完整接通引擎 cancel；`analyzingMove` 改成计数器；修 D2、D9 | 消除整类串局 bug | 中 | 2~3 天 |
| **P3 档案与 DO** | 档案只保留一个事实来源，升降级逻辑挪到 `shared/` 共用；`pendingTool` 持久化，超时消息统一收尾；生产不配口令就拒绝访问，加 `ratelimits`；`/r2-models` 改白名单 | 修 D1、D6，补安全兜底 | 中 | 1~2 天 |
| **P4 浮层与模式收敛** | `useBoardOverlay`（reducer 加联合类型）；纯函数 `deriveBoardMode()` 统一 4 份落子规则和 2 套渲染仲裁；`liveSolvedBrief` 改为派生；4 个弹窗合并成一个 `openDialog` | 删掉约 36 处成对清理和派生 effect，非法组合在类型层面被消除 | 中 | 3 天 |
| **P5 拆 App 与 props 聚合** | 抽出 `useEngineBoot`、`usePreferences`、`useSmartHint`；GameTableView 的 props 按领域聚合成对象（150 → 约 25）；Board19Svg 加 memo 并拆出静态层 | App 减 400 行以上，流式输出不再重绘棋盘 | 中 | 3~4 天 |
| **P6 领域层整理** | `platform/storage.ts`（键登记、校验、`{v,data}` 版本迁移、订阅）加 `gameRepository`；判定输出结构化 `TacticFact`，中文渲染集中到 `copyZh`；overlay 统一由 slide 映射得到；新建 `tactics/tags.ts` 和 `thresholds.ts`；拆掉 `workbenchHelpers` 归位 | 文案可以安全修改，删约 250 行重复 | 中高 | 4~5 天 |
| **P7 引擎模块化（可选）** | `mcts19` 按「是否依赖网络」拆成 movePolicy / endgamePolicy / territory / evaluator / quickReads；约 60 个阈值收进 `aiTuning.ts` 并注明出处；模型缓存加 manifest 版本、完整性校验和自愈 | 策略可以脱离 tfjs 单测 | 中 | 3 天 |
| **测试配套（贯穿各阶段）** | 用 `renderHook` + happy-dom 替换手写 dispatcher；删掉断言原子类的脆弱用例；补规则引擎对拍、持久化、DO 纯逻辑、human 分支的测试；拆分 1665 行的测试文件 | 让重构有保障 | 低 | 随各阶段推进 |

```mermaid
flowchart LR
  P0["P0 闸门+实锤bug"] --> P1["P1 首包减重"] --> P2["P2 对局代际"] --> P4["P4 浮层/模式收敛"] --> P5["P5 拆App/props聚合"]
  P0 --> P3["P3 档案/DO/安全"]
  P2 --> P6["P6 领域层整理"]
  P1 --> P7["P7 引擎模块化(可选)"]
```

---

## 5. 决策记录

| 议题 | 状态 |
|---|---|
| 执行范围 | ✅ 已定：本轮只出报告，不改代码 |
| 引擎取消 | ✅ 已定：完整接通（worker 回 cancelled 错误、client 清理 pending；切局或翻页时取消过期分析） |
| 档案与云同步 | ✅ 已定：存服务端（每个用户一个 `PlayerDO`），用 Cloudflare Access 邮箱验证码登录并取代家庭口令；同步范围为段位档案、错题本、对局棋谱列表、偏好设置；单独开 feature 分支实施 |
| 1~2 段亏损惩罚 | ✅ 已定：方案 A，0/-1 档改为 8~16 visits，惩罚只在已搜索过的候选之间比较，并补 human 分支单测 |

### 云同步实施要点（供 feature 分支参考）

- **Access 需要在 Cloudflare 控制台手动配置**（Zero Trust 团队、Self-hosted 应用、邮箱策略），需要由本人操作或授权；`/r2-models/*`、`/r2-fonts/*` 等静态资源路径要评估是否排除在保护之外，避免 PWA 离线和模型下载受影响。
- **用户 ID**：Worker 校验 `Cf-Access-Jwt-Assertion` 后取出邮箱，执行 `idFromName(email)` 找到对应的 `PlayerDO`；本地开发保留口令兜底。
- **数据模型**：`PlayerDO` 内用 SQLite 存 profile、mistakes、games（SGF 加元信息）、prefs，每条记录带 `updatedAt`，按条目以「最后写入者胜出」合并。升降级逻辑挪到 `shared/` 共用，正好修掉 D1。
- **迁移**：首次登录时把本机 localStorage 一次性上传合并；之后以服务端为准，本地作为离线缓存。正好借这个机会落地报告 3.4 节的 `platform/storage.ts` 和 `gameRepository`。

### 附：档案上云的事实依据（Cloudflare 官方配额）

- **已有数据库**：项目已经在用 SQLite 版 Durable Object（`wrangler.jsonc` 里的 `new_sqlite_classes`），可以直接新增一个「按用户一个实例」的 `PlayerDO`；也可以另开 D1。
- **免费计划配额**：
  - DO SQLite：账户总存储 5GB，每天写 10 万行、读 5000 万行，超出后当天停用。
  - D1：单库 500MB，每天写 10 万行、读 500 万行。
  - 家庭使用每局结算只写几行，远远用不到上限。
- **付费计划**（$5/月）：基本按量计费，不会被限死。
- **登录方式候选**：
  - ① Cloudflare Access 邮箱一次性验证码（已选）：免费 50 人，登录页由 Cloudflare 托管，Worker 从请求头读取已验证的邮箱作为用户 ID，可以顺带替代家庭口令；
  - ② 自建邮箱验证码：需要发信服务和会话管理，工作量大；
  - ③ 家庭口令 + 选昵称：最简单，但不能防止冒用。
