# 弈境（go-coach）国际化与中日韩多规则设计规格（v2 定稿）

> 分支：`feat/i18n-multirule`（基于 `main` @ `aea8e3f`）
> 状态：实施中（完成后提 PR 交 Codex 复审，通过后 merge & deploy）

## 1. 目标与核心决策

- **覆盖语言**：`zh-CN`（简体中文）、`ja`（日本語）、`ko`（한국어）、`en`（English）。
- **覆盖规则**：`chinese`（中国数子，默认 7.5 目，让子还子）、`japanese`（日本数目，默认 6.5 目，让子不还子）、`korean`（韩国数目，默认 6.5 目，让子不还子）。
- **技术栈**：`i18next` + `react-i18next`（零宏编译负担，Vite / Vitest / Cloudflare Workers 三端一致）+ 原生 `Intl.Segmenter` / `Intl.*` + `@fontsource-variable/cormorant-garamond`（英文衬线）+ 现有 R2 字体架构（日韩不打入 `dist/`）。
- **Worker 隔离**：按请求使用 `i18next.getFixedT(locale)`，严禁在并发 Worker 中切换全局语言。
- **语言与规则解耦**：语言（`locale`）不等于规则（`ruleset`）；首次按语言给默认规则，随时可在设置/开局切换，导入 SGF 严格保真 `RU[...]` 与 `KM[...]`。

## 2. 默认语言策略（`shared/i18n.ts`）

优先级从高到低：
1. URL 参数 `?lang=`（支持 `zh-CN` / `ja` / `ko` / `en` 及 `zh` 等前缀匹配）
2. 本机显式选择 `localStorage['go-coach:locale']`（**仅用户主动切换时写入**，自动探测不落盘）
3. 账号云端偏好 `PlayerDO` `SyncedPreferences.locale`（按时间戳 LWW 同步）
4. 浏览器语言探测 `navigator.languages`（有序数组遍历）→ 回退 `navigator.language`
5. 最终兜底：`en`（第五语种用户展示英文）

> `index.html` 内联脚本在首帧同步写入 `<html lang="..." data-locale="...">`，零闪烁。

## 3. 棋果状态结构化迁移（修复 P1 #1）

- `RecentGameEntry` 与 `SyncedGameEntry` 新增：
  - `ruleset?: GoRuleset`
  - `resultCode?: string`（标准 SGF 格式：`B+R` / `W+R` / `B+3.5` / `0`）
  - `resultReason?: 'count' | 'ai_resign' | 'player_resign' | 'manual_resign'`
- 统一通过 `isGameFinished(entry)`（`Boolean(entry.resultCode?.trim() || entry.resultZh?.trim())`）判定终局，兼容历史 `resultZh` 数据。
- `useCloudSync.ts` 指纹计算纳入 `resultCode ?? resultZh ?? ''` 与 `ruleset ?? ''`。

## 4. 中日韩多规则与 KataGo V7 特征校准（修复 P1 #2 & #3）

对照上游 KataGo `cpp/neuralnet/nninputs.cpp` (`NNInputs::fillRowV7`) 与 `cpp/game/boardhistory.cpp` (`currentSelfKomi`)：

| 特征通道 | 中国规则 (`chinese`) | 日 / 韩规则 (`japanese` / `korean`) |
| --- | --- | --- |
| `global[5]` | `selfKomi / 20.0`（白方基准 = `komi + handicapBonus`） | `selfKomi / 20.0`（白方基准 = `komi + whiteBonusScore`） |
| `global[6]`, `global[7]` | `1.0`, `0.5` (`KO_POSITIONAL`) | `0.0`, `0.0` (`KO_SIMPLE`) |
| `global[8]` | `0.0` | `0.0` |
| `global[9]` | `0.0` (`SCORING_AREA`) | `1.0` (`SCORING_TERRITORY`) |
| `global[10]`, `global[11]` | `0.0`, `0.0` (`TAX_NONE`) | `1.0`, `0.0` (`TAX_SEKI`) |
| `global[12]`, `global[13]` | `0.0`, `0.0` | `0.0`, `0.0` |
| `global[14]` | `passWouldEndPhase ? 1 : 0` | `passWouldEndPhase ? 1 : 0` |
| `global[18]` | 19×19 奇数盘贴目奇偶波 | `0.0` |
| `spatial[18]`, `spatial[19]` | 当前领地控制图 `scratchArea` | 全置 `0.0`（`SCORING_TERRITORY` 且 `encorePhase < 2`） |

其中日韩等效贴目偏移：
```text
whiteBonusScore = (blackStones - whiteStones) - (blackCaptures - whiteCaptures)
```
与 KataGo 每手非虚着 chill 1 目及初始摆子规则严格等价。

唯一计分真源 `src/core/scoring.ts` (`scorePositionByRuleset`) 供 MCTS 双停手终局、形势判断、战报共用；MCTS 与直接评估缓存键统一包含 `ruleset` 与 `effectiveKomi`。

## 5. 里程碑

- **M1**：`shared/rules.ts`、`shared/i18n.ts`、四语词典、`i18next` 运行时、棋果结构化修复（P1 #1）、全 UI 四语迁移。
- **M2**：本地棋理分析器、渐进无剧透提示与战术覆盖层多语化。
- **M3**：中日韩多规则引擎闭环（`Board19.territoryScore`、`scoring.ts`、SGF `RU/KM` 保真、KataGo V7 校准、MCTS 终局与缓存键统一、形势判断与战报适配）。
- **M4**：Worker 四语 Prompt Cache 分桶（不写死具体规则/贴目）、`getFixedT` 隔离、结构化错误码与四语 OTP 邮件、动态 `manifest.json`。
- **M5**：多语字体（`:lang(...)`）、`Intl.Segmenter` 四语 TTS 分流、全面单测与 Playwright E2E 验证。
