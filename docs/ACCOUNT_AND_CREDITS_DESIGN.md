# 弈境（go-coach）账号与 Credit 系统架构设计方案

> 分支：`feat/account-system`（基于 `origin/main` @ `b492eca`）
> 状态：一期范围为邮箱验证码注册与登录，后续阶段为设计预案
> 关联文档：[ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md)（§5 云同步决策记录）、[PLAN.md](./PLAN.md)

---

## 一期交付范围（优先于下文备选方案）

- 统一邮箱入口，首次验证 6 位验证码成功后创建账号，再次验证登录原账号。并发首次验证不得重复建号。验证码限次、限时、单次消费，发送按邮箱和 IP 限频。
- 不硬编码后缀白名单。优先验收 QQ、163、126、Gmail、Outlook/Hotmail、iCloud 的实际收件及登录。邮箱地址登录不依赖第三方 OAuth。
- Resend 主发，Brevo 备用。明确日/月额度耗尽即切换，恢复后切回。结果未知先在原通道幂等重试，仍未知则等待用户冷却后主动重发。永久退信和投诉不切换。Cloudflare Email Sending 仅作备选。
- 游客可本地下棋。登录会话支持刷新保持与退出失效。状态查询和 WebSocket 在 M1 同步按服务端 user_id 和 gameId 隔离。注册不自动授予云端 AI 权限。
- 默认展示小光和现有近藤光头像，并将昵称与头像自定义编辑（裁剪上传及恢复默认）一并纳入一期交付。Apple、Google、Microsoft 登录和绑定、短信、积分、支付及云同步均不阻塞一期。后续按已登录用户主动绑定，不按同邮箱自动合号。

## 1. 背景与重构文档衔接

### 1.1 为什么升级原 `ARCHITECTURE_REVIEW.md` §5 方案

原 [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md) §5 在家庭自用阶段选定了 **Cloudflare Access 邮箱一次性验证码（OTP）**。当产品扩展到「面向公众开放 + 多登录方式 + 苹果设备智能识别 + Credit 计费 + 兑换码 + 商业付费」时，Cloudflare Access 出现以下硬性局限：

| 维度 | Cloudflare Access（原方案） | Cloudflare 原生应用层账号体系（推荐方案） |
| :--- | :--- | :--- |
| **用户规模与成本** | 免费版硬限制 **50 个独立用户（seat）**，第 51 人直接阻断；付费 **$7/用户/月** | **无席位费**；基于 Workers + D1 + Email Sending，成本仅随调用量与发信量线性增长 |
| **游客先玩体验** | 强制拦截页面，弹出 Cloudflare 托管企业风登录页 | 支持「**游客免登录使用本地 KataGo 棋盘与拍谱**」，点击云同步/AI 教练/兑换码时再弹窗登录 |
| **设备感知与品牌 UI** | 难以实现「仅苹果设备置顶 Apple 登录」的定制交互 | 完全自主的登录弹窗，可精准适配 iPadOS/Safari PWA 独立窗口与少儿友好中文 UI |
| **国内邮箱送达率** | 走 Cloudflare Access 共享发信池，无直投诊断，且对 QQ/163 易进垃圾箱 | 独立发信子域配齐 SPF/DKIM/DMARC，并抽象 `EmailProvider` 支持切 Resend 或阿里云 DirectMail |
| **Credit / 兑换码 / 付费** | 无账本能力，仍需自建数据库与订单体系 | 同一套 **D1 全局关系库** 统一承载身份、会话、钱包、不可变账本、兑换码与订单 |
| **多端与账号绑定** | 单邮箱身份，难处理 Apple Private Relay 与多方式绑定 | `users (1) : auth_identities (N)` 模型，无缝绑定邮箱/Apple/Google/Microsoft/手机号 |

**结论**：保持 **100% 运行在 Cloudflare 边缘生态**（零额外服务器、严守单次 Worker 低 CPU 开销），但从 Zero Trust 门禁升级为 **Workers + D1 + Cloudflare Email Sending + OAuth + PlayerDO** 的应用层账号与计费体系。

---

## 2. 总体架构与存储分工

```mermaid
flowchart TB
  Client["前端 PWA / iPad Safari / 桌面浏览器"]
  Worker["Cloudflare Worker 边缘入口 (worker/index.ts)"]
  D1["Cloudflare D1 (SQLite)<br/>全局身份中心 + Session + Credit 账本 + 兑换码 + 订单"]
  PlayerDO["PlayerDO (按 user_id 命名)<br/>段位档案 / 错题本 / 对局索引 / 偏好云同步"]
  CoachDO["GameCoachDO (按 user_id:gameId 隔离)<br/>单局对话流 / WS Hibernation / 两阶段扣费"]
  R2["R2 MODEL_BUCKET<br/>KataGo / Kokoro / 字体 (游客免登录可用)"]
  Email["EmailProvider 抽象<br/>Cloudflare Email Sending / Resend / 阿里云 DirectMail"]
  OAuth["OAuth IdPs<br/>Apple / Google / Microsoft"]

  Client -->|"Cookie 会话 + Turnstile"| Worker
  Worker --> R2
  Worker --> D1
  Worker --> PlayerDO
  Worker --> CoachDO
  Worker --> Email
  Worker --> OAuth
```

### 2.1 为什么是「D1 + PlayerDO + GameCoachDO」三层分工

| 存储层 | 负责数据 | 选用理由 | 官方免费/付费配额参考 |
| :--- | :--- | :--- | :--- |
| **Cloudflare D1（SQLite）** | `users`、`auth_identities`、`sessions`、`email_otps`、`credit_wallets`、`credit_grants`、`credit_ledger`、`redemption_codes`、`redemption_claims`、`billing_orders` | **跨用户全局唯一约束**（邮箱/OAuth `sub`/手机号）、**兑换码并发原子核销**、**支付 Webhook 幂等入账**、全局对账必须依赖全局关系库；单用户 DO 无法做跨用户防重与全局查询 | Free：500MB/库、500 万读/天、10 万写/天<br/>Paid（$5/月）：250 亿读/月、5000 万写/月、5GB 存储 |
| **PlayerDO（`idFromName(userId)`）** | 段位档案、错题本、对局棋谱列表与元信息、偏好设置 | 承接 `ARCHITECTURE_REVIEW.md` §5；**必须使用不可变 `user_id`（ULID）而非邮箱命名**，避免换绑邮箱或 Apple Private Relay 造成档案漂移 | 复用现有 `new_sqlite_classes` 免费/付费配额 |
| **GameCoachDO（隔离升级）** | 单局 SGF、LLM 只追加对话轨迹、客户端工具挂起恢复、AI 扣费上下文 | 现网 `/api/session/:gameId/*` 未校验归属用户，升级为验证会话所属 `user_id`（或 DO 名称改为 `${userId}:${gameId}`）彻底杜绝跨账号串局访问 | 复用现有 `GAME_COACH_DO` |

### 2.2 游客模式与 PWA 离线兼容

- **免登录可用路径**：`/r2-models/*`、`/r2-fonts/*`、静态资源、本地 `KataGo` 推理与对弈、本地拍照识谱、本地 `localStorage` 对局保存。确保首次打开、模型预热与 PWA 离线运行零阻断。
- **需登录门控路径**：云端 AI 教练对话（`GameCoachDO` WS/State）、`PlayerDO` 多端云同步、兑换码核销与 Credit 查询/充值、弈客云端抓谱（`/api/yike-sgf`）。
- **首次登录数据迁移**：用户登录后首次连接 `PlayerDO`，将本机 [storage.ts](../src/platform/storage.ts) 中的段位、错题本、对局快照与偏好按条目 `updatedAt`（最后写入者胜出）一次性合并上传至服务端；此后以服务端为准，本地作为离线缓存。

---

### 2.3 昵称与头像（已并入一期交付）

- 新账号和游客默认昵称「小光」，头像复用 `src/core/characters.ts` 中的 `HIKARU_CHARACTER.avatarUrl`（近藤光）。首次登录可直接下棋，资料编辑可跳过。
- 在「账号 → 编辑资料」独立修改昵称、上传并裁剪头像、预览、保存或分别恢复默认。昵称去除首尾空白后允许 1～20 个可见字符，可重名，不用邮箱前缀填充。身份、棋谱归属和积分始终使用 `user_id`。
- 登录后通过 `GET/PATCH /api/me/profile` 读写本人资料。空昵称字段和空头像引用分别表示沿用默认值。上传仅接受 JPEG、PNG、WebP，服务端限制大小和解码像素、校验并重编码为 256×256 WebP，移除元数据。私有 R2 按用户分区存储，D1 只保存服务端生成的对象键。更新失败保留原头像，成功后清理旧文件。
- 账号入口、人机对局本人铭牌、练习反馈及教练称呼统一读取资料。佐为仍为教练，导入 SGF 的原始棋手名和历史记录不随改名变化。退出或切换账号时清除上个账号的资料缓存。
- 验收覆盖首次默认显示、单独修改及恢复、刷新与跨设备读取、上传失败、同设备换号隔离、导入棋谱保留原名。

## 3. 登录方式设计（回应需求 1~4）

### 3.1 基础身份模型

采用业界标准的 `users (1) : auth_identities (N)` 解耦模型：
- 内部主键 `user_id` 采用不可变 **ULID**（不直接暴露邮箱，也避免未来换绑破坏外键和 DO 名称）；
- 每种登录方式都归一化为 `(provider, provider_subject)` 记录在 `auth_identities` 中，支持同一账号绑定多种登录方式。

| `provider` | `provider_subject` 来源 | 邮箱验证可信度 | 费用 / 门槛 |
| :--- | :--- | :--- | :--- |
| `email_otp` | 规范化小写邮箱（`email.trim().toLowerCase()`） | 高（本系统验证码核验） | Workers Paid（$5/月）含 3,000 封/月 |
| `apple` | Apple OIDC `sub`（Team 级稳定唯一） | 真邮箱高；`@privaterelay.appleid.com` 为中继邮箱 | **Apple Developer Program $99/年** |
| `google` | Google OIDC `sub` | `email_verified === true` 时高 | 免费注册 OAuth 应用 |
| `microsoft` | Entra ID `oid` / `sub`（含个人 Outlook/Hotmail 与 M365） | 需区分已验证个人邮箱与部分企业/UPN 别名 | 免费注册应用；**国内通常可直连** |
| `phone`（V2 预留） | E.164 标准手机号（如 `+8613800138000`） | 高（短信 OTP 核验） | 无永久免费商用短信（见第 4 节） |

---

### 3.2 ① 邮箱登录（Cloudflare Email Sending + 6 位 OTP）

#### 为什么选 6 位数字验证码（OTP）而非 Magic Link
1. **iPad PWA 独立窗口友好**：点击邮件里的 Magic Link 链接会跳回系统 Safari，无法回到「添加到主屏幕」的 PWA 独立容器，导致登录态割裂；6 位 OTP 直接在原窗口输入即可完成。
2. **国内邮箱过审率更高**：不含跳转追踪链接的纯中文短验证码邮件，在 QQ/163 反垃圾策略下拦截率明显低于带长 Token URL 的链接邮件。
3. **防扫描器误消耗**：部分企业邮箱安全网关会预抓取 URL，导致 Magic Link 失效；OTP 必须人工回填，不受预抓取影响。

#### Cloudflare 配置与平台限制（核心事实）
在 `wrangler.jsonc` 中新增 Workers 原生 `send_email` Binding（无需管理第三方发信 API Key）：
- 使用现有域名 `tensio.cc` 下的独立发信子域，例如 `noreply@mail.tensio.cc`（与主站声誉隔离）。
- **Workers Free 计划限制**：Cloudflare `Email Sending` 在 Free 计划下**仅允许发给账户内预先验证过的收件人地址**；向任意外部用户发信会返回 `E_RECIPIENT_PLAN_RESTRICTED` 错误。
- **Workers Paid 计划（$5/月基础费）**：解锁向**任意外部邮箱**发信；每月包含 **3,000 封**，超出部分 **$0.35 / 1,000 封**（硬退信与被接收邮件计入配额）。
- **每日冷启动限额**：新开通账户有保守的每日发信上限，随低退信率与良好声誉自动上调；超限返回 `E_DAILY_LIMIT_EXCEEDED`（REST 为 429，SMTP 为 `451 4.7.1`）。
- **合规限制**：仅限事务性邮件（验证码、账单回执、安全通知），禁止用于营销群发。

#### 安全与防刷链路
- **Cloudflare Turnstile**（免费）：发码接口 `POST /api/auth/email/send-otp` 强制校验服务端 Siteverify；
- **多维限流**：同邮箱 **60 秒冷却**、同邮箱每小时 ≤ 5 次、同 IP 每小时 ≤ 20 次；
- **OTP 存储安全**：D1 中只存 `HMAC-SHA256(otp, OTP_PEPPER)`（不存明文），**10 分钟有效**，单码最多 **5 次**错误尝试即作废，验证成功后立即删除/标记已用；
- **防止邮箱枚举**：若后续支持「仅限已有账号操作」场景，统一返回中性提示文案。

---

### 3.3 ② 自定义邮箱与国内 QQ / 163 专项说明

1. **是否支持自定义邮箱、QQ、163？**
   - 在 **Workers Paid** 计划下，Cloudflare 对收件人域名**没有白名单限制**，技术上支持任意符合 RFC 的邮箱（含 `@qq.com`、`@foxmail.com`、`@163.com`、`@126.com`、`@yeah.net` 及用户企业/个人自建域名邮箱）。
2. **国内邮箱的真实风险与痛点**
   - 网易（`163.com` / `126.com`）与腾讯（`qq.com`）对**海外云服务商的共享发信 IP** 审核极严：
     - **网易 163/126**：最严格，对新域名、发信突发、排版花哨或含外链的邮件极易进垃圾箱甚至拒收；
     - **腾讯 QQ**：会参考过去 60 天的历史发信量曲线，突然放量会触发延迟接收或软退信（Soft Bounce）。
3. **送达率优化与 `EmailProvider` 路由抽象**
   - 必须配齐发信认证记录：Cloudflare Onboarding 自动配置子域 **SPF** 与 **DKIM**，再手动为根域与子域补齐 **DMARC**（初期 `p=none` 观察，稳定后转 `p=quarantine`）。
   - 邮件正文**同时包含 `text` 纯文本与极简 `html`**，使用纯中文标题与清晰验证码，不贴追踪像素和多余外链。
   - 后端抽象统一 `EmailProvider` 接口（策略路由）：
     - **默认通道**：`CloudflareEmailProvider`（`env.EMAIL` Binding，Paid 计划下零额外配置、成本最低）；
     - **Free 过渡 / 容灾备用通道**：`ResendEmailProvider`（免费 **3,000 封/月、100 封/天**，无需 Paid 即可向外部邮箱发信，但同样走海外 IP）；
     - **国内高送达兜底（按需开启）**：若上线后发现 QQ / 163 进箱率不理想，可按收件人域名后缀将 `@qq.com`、`@163.com`、`@126.com`、`@foxmail.com` 自动路由至 **阿里云邮件推送 DirectMail**（国内 IP，送达率显著优于海外共享 IP，按量计费极低）。

---

### 3.4 ③ Apple 登录（Sign in with Apple）

1. **前置硬门槛与费用**
   - 必须拥有付费且有效期的 **Apple Developer Program（$99/年）**，才能在后台创建 **Services ID**、注册域名/回调地址、生成 `.p8` 私钥（Sign in with Apple Key）；
   - 免费 Apple ID 无法配置 Web OAuth；开通后**无按次登录调用费**。
2. **服务端实现要点（Cloudflare Workers 原生兼容）**
   - 回调协议：Apple 要求携带 `scope=name email` 时使用 `response_mode=form_post`（`POST /api/auth/oauth/apple/callback`），`Set-Cookie` 需注意 `SameSite`（CSRF `state` cookie 用短期 `SameSite=None; Secure` 或配合双重 nonce 校验）；
   - **动态签发 `client_secret`**：使用 Web Crypto API（`crypto.subtle`）读取 Worker Secret 中的 `.p8`（PKCS#8 ES256）私钥，按需现签有效期 5~10 分钟的 JWT 作为 `client_secret`，**彻底免除每 6 个月手动轮换静态 Secret**；
   - **验证 `id_token`**：拉取 Apple JWKS（`https://appleid.apple.com/auth/keys`，在 Worker 内存/Cache 短缓存）校验 RS256 签名、`iss`、`aud` 与 `exp`。
3. **苹果设备识别策略**
   - iOS / iPadOS / macOS 检测函数（注意 **iPadOS 13+ Safari 默认桌面 UA 会伪装成 `Macintosh`**）：
     ```ts
     export function isAppleDevice(): boolean {
       if (typeof navigator === 'undefined') return false;
       const ua = navigator.userAgent || '';
       const platform =
         (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
           ?.platform || navigator.platform || '';
       if (/iPhone|iPad|iPod/i.test(ua)) return true;
       if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
         // 覆盖 macOS 与伪装成 Macintosh 的 iPadOS（maxTouchPoints > 1）
         return true;
       }
       return false;
     }
     ```
   - **UI 展示原则**：
     - 识别为**苹果设备**：弹窗**顶部主推**「通过 Apple 登录」按钮（符合 HIG 视觉规范，转化率最高）；
     - 识别为**非苹果设备**（Windows / Android）：主视图不突出显示 Apple 按钮，但在「**更多登录方式**」折叠入口里保留——**防止用户在 iPad 用 Apple 注册后，换到 Windows 电脑无法登回同一账号**。
4. **Private Relay（隐藏邮件）处理**
   - 允许用户选择隐藏真实邮箱（Apple 返回 `xxx@privaterelay.appleid.com`）；
   - 账号底层绑定的是 Apple 不可变 `sub` 而非邮箱字符串；
   - 仅在首次授权回调的 `POST` 表单中返回 `user.email` / `user.name`，必须首次立即入库；
   - 如后续需要向 Private Relay 邮箱发送账单或通知邮件，需在 Apple Developer 后台 → *Sign in with Apple for Email Communication* 登记发信域名 `mail.tensio.cc` 并通过 SPF 检查。

---

### 3.5 ④ Google 与 Microsoft 登录（及账号关联规则）

1. **接入要点与网络可用性**
   - **Google OAuth / OIDC**：免费创建应用（Web Client ID + Secret），校验 `id_token` 中 `email_verified === true`；在国内网络环境下通常受限，**不能作为唯一主入口**，适合海外及具备访问条件的用户。
   - **Microsoft Entra ID（`common` 或 `consumers`）**：免费注册应用，同时支持个人 `@outlook.com` / `@hotmail.com` / `@live.com` 及 M365 组织账号；**国内直连可用性远高于 Google**，非常适合作为国内一键免密登录补充。
2. **「相当于也是登记邮箱？」**
   - 用户体验上确实相当于「免输验证码快速登记并登录邮箱」；
   - **底层数据模型上不能仅以邮箱字符串作主键**：必须以 `(provider, provider_subject)` 写入 `auth_identities`，`users.primary_email` 仅作展示和通知地址。
3. **安全关联 / 自动合并策略（防账号劫持）**
   - **允许自动合并到同一 `user_id`**：仅当**现有账号邮箱已验证** 且 **新登录 IdP 明确返回 `email_verified === true` 的真实邮箱**（例如 Google `@gmail.com`、已验本地 `email_otp`、Apple 非 Private Relay 且 `email_verified === true`），并统一 `toLowerCase()` 后匹配（不盲目做 Gmail `+alias`/点号折叠以免误合）。
   - **禁止盲目自动合并**：Microsoft 某些企业/未验证 UPN 邮箱、或任意 `email_verified` 为 false/缺失的情况，不得仅凭相同邮箱自动挂入已有账号，改为提示「该邮箱已存在账号，请先用原方式登录后在**账号设置 → 关联登录方式**中手动绑定」。
   - **解绑保护**：用户至少须保留 **1 种**可用登录方式，禁止解绑最后一个身份。

---

## 4. 手机号作为登录账号调研（回应需求 5）

### 4.1 核心结论

**技术上完全可行（建议 V1 在 Schema 中预留），但不建议在 V1 强上短信登录，归入 V2 迭代。**

### 4.2 是否存在永久免费服务？

**生产环境没有永久免费的商用短信验证码服务。**
- **Firebase Auth**：邮箱/社交登录免费 50,000 MAU，但 **Phone SMS 已无免费额度**，必须绑定信用卡升级 Blaze 计划按条计费（美/加/印度约 **$0.01/条**，英欧/拉美 **$0.04~$0.06+/条**，部分地区可达 **$0.35+/条**）。
- **阿里云 / 腾讯云 / Twilio**：仅提供几十到约 100 条**新手测试体验包**，仅够联调，生产发信均需付费。

### 4.3 2025–2026 国内监管与主流服务商对比

| 服务商 | 免费额度 | 付费模型与参考单价 | 个人开发者门槛（关键） | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **腾讯云国内短信** | 仅少量新户体验包 | 资源包/按量约 ¥0.035~¥0.05/条 | **极高**：2025 年 9 月起停止新增个人认证自用资质，难以申请新签名，基本需企业主体 | 已有企业主体、国内主力 |
| **阿里云传统短信（SMS）** | 仅少量新户体验包 | 资源包/按量约 ¥0.035~¥0.045/条 | **高**：严格核验企业资质、已备案域名/上线 App 证明 | 已有企业主体 + 自定义签名品牌 |
| **阿里云「号码认证服务（短信认证）」** | 少量测试 | 资源包/按量约 **¥0.035~¥0.045/条** | **低（个人唯一逃生舱）**：无需企业资质、无需自定义签名审核，直接调 `SendSmsVerifyCode`，使用平台公共签名与标准模板 | 个人开发者想快速合规支持 `+86` 短信登录 |
| **Firebase Auth（Phone）** | **无免费短信额度** | 按目标国家每条计费（$0.01~$0.35+） | 需海外信用卡开 Blaze，国内送达率与合规性不佳 | 纯海外用户 |
| **Twilio Verify** | 仅试用金/测试号 | **$0.05/次成功验证 + 短信通道费**（美国约 $0.061/次） | 需防 SMS Pumping 刷量；发中国大陆成本高且网关严格 | 纯海外、高防欺诈场景 |

### 4.4 风险与 V2 落地建议

1. **SMS Pumping（盗刷账单）风险**：短信登录是黑产最爱攻击的成本黑洞，一旦上线必须叠加强制 Turnstile + 号码段风控 + 单 IP/单日总预算熔断阈值。
2. **替代/演进路径**：
   - V1 阶段：国内用户优先用 **QQ/163/任意邮箱 OTP + Microsoft 一键登录**，苹果设备叠加 **Apple 登录**；
   - V2 阶段：若国内用户增长需要手机号，优先二选一：
     1. 个人主体直接接 **阿里云号码认证服务（短信认证）**（低成本无审核门槛，仅牺牲自定义签名）；
     2. 拓展微信小程序/App 端时接 **微信手机号一键授权** 或注册企业主体后切标准短信。

---

## 5. Credit 计费与兑换码系统设计（回应需求 6）

### 5.1 核心设计原则

1. **复式不可变账本（Append-only Ledger）**：`credit_ledger` 只追加不修改/不删除；任何余额变化都必须伴随一条带唯一 `idempotency_key` 的流水，支持随时对账与审计。
2. **整数最小单位**：点数全部使用 `INTEGER`（例如 `1 点 = 1 credit`，或预留 `100 子单位 = 1 点` 以支持更细粒度折扣，建议采用 `credits` 整数存，避免一切浮点误差）。
3. **区分「赠送/兑换额度」与「付费额度」**：便于处理**有效期优先扣减**（先扣最快过期的赠送/活动额度，再扣永久付费额度）以及**合规退款核对**。
4. **AI 调用两阶段扣费（Reserve → Settle / Refund）**：绝不先白嫖调用再扣费，也绝不因 LLM 报错/超时白扣用户点数。

### 5.2 D1 数据库 Schema 草案（SQLite DDL）

```sql
-- 1. 用户主表
CREATE TABLE users (
  id TEXT PRIMARY KEY,                     -- ULID，不可变，同时作为 PlayerDO 的 idFromName
  primary_email TEXT,                      -- 展示与通知邮箱（可为空，兼容未来纯手机号账号）
  primary_email_verified INTEGER NOT NULL DEFAULT 0,
  primary_phone TEXT,                      -- V2 预留：E.164 格式
  display_name TEXT NOT NULL DEFAULT '',
  avatar_key TEXT,                         -- NULL 使用默认头像，否则为私有 R2 对象键
  role TEXT NOT NULL DEFAULT 'user',       -- 'user' | 'vip_unlimited' | 'admin'
  status TEXT NOT NULL DEFAULT 'active',   -- 'active' | 'suspended' | 'deleted'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 2. 多登录方式身份映射表
CREATE TABLE auth_identities (
  id TEXT PRIMARY KEY,                     -- ULID
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,                  -- 'email_otp' | 'apple' | 'google' | 'microsoft' | 'phone'
  provider_subject TEXT NOT NULL,          -- OIDC sub / 规范化邮箱 / E.164 手机号
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  is_private_relay INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  UNIQUE(provider, provider_subject)
);
CREATE INDEX idx_auth_identities_user ON auth_identities(user_id);
CREATE INDEX idx_auth_identities_email ON auth_identities(email) WHERE email IS NOT NULL;

-- 3. 服务端 Session（Cookie 仅存随机 Token 的 SHA-256 哈希）
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                     -- token_hash (SHA-256 hex)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent TEXT,
  device_hint TEXT,                        -- 'ios' | 'ipados' | 'macos' | 'windows' | 'android' | 'other'
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- 4. 邮箱 / 手机 OTP 临时表
CREATE TABLE otp_challenges (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,                   -- 'email' | 'phone'
  target TEXT NOT NULL,                    -- 规范化小写邮箱或 E.164 手机号
  purpose TEXT NOT NULL,                   -- 'login' | 'bind'
  code_hash TEXT NOT NULL,                 -- HMAC-SHA256(code, OTP_PEPPER)
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  ip_hash TEXT,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_otp_target_created ON otp_challenges(channel, target, created_at);

-- 5. Credit 钱包快照（单用户一行，便于快速预检）
CREATE TABLE credit_wallets (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  grant_balance INTEGER NOT NULL DEFAULT 0 CHECK (grant_balance >= 0),
  paid_balance INTEGER NOT NULL DEFAULT 0 CHECK (paid_balance >= 0),
  reserved_balance INTEGER NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0),
  updated_at INTEGER NOT NULL
);

-- 6. Credit 额度批次（支持到期时间与来源追踪）
CREATE TABLE credit_grants (
  id TEXT PRIMARY KEY,                     -- ULID
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,               -- 'signup_bonus' | 'redeem_code' | 'purchase' | 'subscription' | 'admin_adjust'
  source_ref TEXT NOT NULL,                -- 订单号 / 兑换码批次ID / 管理员备注
  bucket TEXT NOT NULL,                    -- 'grant' | 'paid'
  initial_amount INTEGER NOT NULL CHECK (initial_amount > 0),
  remaining_amount INTEGER NOT NULL CHECK (remaining_amount >= 0),
  expires_at INTEGER,                      -- NULL 表示永久有效
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_credit_grants_available
  ON credit_grants(user_id, remaining_amount, expires_at);

-- 7. Credit 不可变流水账本（所有变动必须落账）
CREATE TABLE credit_ledger (
  id TEXT PRIMARY KEY,                     -- ULID
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,    -- 如 'reserve:msg_xxx', 'settle:msg_xxx', 'redeem:code_xxx:user_xxx', 'order:pi_xxx'
  kind TEXT NOT NULL,                      -- 'grant' | 'redeem' | 'purchase' | 'ai_reserve' | 'ai_settle' | 'ai_refund' | 'expire' | 'admin_adjust'
  delta_grant INTEGER NOT NULL DEFAULT 0,
  delta_paid INTEGER NOT NULL DEFAULT 0,
  delta_reserved INTEGER NOT NULL DEFAULT 0,
  balance_after_available INTEGER NOT NULL,
  ref_type TEXT,                           -- 'coach_message' | 'redemption_code' | 'billing_order' | 'yike_import'
  ref_id TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',    -- 记录 model/provider/input_tokens/cached_tokens/output_tokens/cost_usd_micro 等
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_credit_ledger_user_created ON credit_ledger(user_id, created_at DESC);

-- 8. 兑换码表（支持一次性专属卡密 & 限次公开活动码）
CREATE TABLE redemption_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,          -- SHA-256(normalized_code)，库内不存明文防泄漏
  code_prefix TEXT NOT NULL,               -- 仅存前 4 位便于后台排查（如 'GOCO'）
  batch_name TEXT NOT NULL,                -- 如 '2027-spring-promo'
  credit_amount INTEGER NOT NULL CHECK (credit_amount > 0),
  grant_ttl_days INTEGER,                  -- NULL 永久，否则兑换后 N 天过期
  max_redemptions INTEGER NOT NULL DEFAULT 1,
  redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count <= max_redemptions),
  per_user_limit INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER,
  expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',   -- 'active' | 'disabled'
  created_at INTEGER NOT NULL
);

-- 9. 兑换核销记录（防同一用户重复刷通用码）
CREATE TABLE redemption_claims (
  id TEXT PRIMARY KEY,
  code_id TEXT NOT NULL REFERENCES redemption_codes(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  grant_id TEXT NOT NULL REFERENCES credit_grants(id),
  created_at INTEGER NOT NULL,
  UNIQUE(code_id, user_id)
);

-- 10. 商业订单表（V2 接入支付网关预留）
CREATE TABLE billing_orders (
  id TEXT PRIMARY KEY,                     -- 内部订单号
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,                  -- 'stripe' | 'lemonsqueezy' | 'creem' | 'wechat' | 'alipay'
  provider_order_id TEXT NOT NULL,         -- 网关幂等键
  sku_id TEXT NOT NULL,                    -- 如 'pack_100' / 'pack_500' / 'pro_monthly'
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,                  -- 'USD' | 'CNY'
  credit_amount INTEGER NOT NULL,
  status TEXT NOT NULL,                    -- 'pending' | 'paid' | 'refunded' | 'failed'
  raw_webhook_json TEXT,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  UNIQUE(provider, provider_order_id)
);
```

### 5.3 兑换码并发安全核销流程

在一次 D1 `batch()` / 事务中原子执行（杜绝并发超发）：
1. 规范化用户输入（去空格/连字符、转大写），计算 `code_hash`；
2. 检查码状态、有效期、且 `redemption_claims` 中不存在 `(code_id, user_id)`；
3. 条件更新 `UPDATE redemption_codes SET redeemed_count = redeemed_count + 1 WHERE id = ? AND status = 'active' AND redeemed_count < max_redemptions AND (expires_at IS NULL OR expires_at > ?)`，检查 `changes === 1`；
4. 插入 `redemption_claims`、`credit_grants`、`credit_ledger`（`idempotency_key = redeem:${codeId}:${userId}`）并更新 `credit_wallets.grant_balance`。

### 5.4 对接 AI 调用的两阶段扣费闭环

**计费边界**：
- **永久免费（0 点）**：本地 `KataGo` 对弈、形势判断、4 路分析、错题重练、拍照识谱（OCR）、本地规则简评（`localCoachFallback.ts`）。
- **消耗 Credit**：云端 LLM 教练（[gameCoachDO.ts](../worker/gameCoachDO.ts) 驱动的 `geminiResponses.ts` / `openaiResponses.ts`）、可选弈客云端无头浏览器抓谱（`/api/yike-sgf`）。
- **白名单免扣**：`users.role IN ('admin', 'vip_unlimited')` 走免扣账通道（仍记录 token 成本流水供内部观察），无缝覆盖开发者/家庭自用场景。

**改造现有 SSE 客户端采集真实用量**：
- [worker/geminiResponses.ts](../worker/geminiResponses.ts)：解析流式事件中的 `usageMetadata`（`promptTokenCount`、`cachedContentTokenCount`、`candidatesTokenCount`、`thoughtsTokenCount`）；
- [worker/openaiResponses.ts](../worker/openaiResponses.ts)：解析 `response.completed` 事件中的 `response.usage`（`input_tokens`、`input_tokens_details.cached_tokens`、`output_tokens`）；
- 将 `usage` 通过回调/返回值传给 `GameCoachDO`。

**两阶段扣费时序**：
1. **`ai_reserve`（调用上游 LLM 前）**：
   - 计算本次请求预估最大点数（例如单手点评 1 点、自由追问 2 点、赛后深度复盘 5 点）；
   - Worker/DO 调内部账本服务：校验 `(grant_balance + paid_balance - reserved_balance) >= estimate`，用 `idempotency_key = reserve:${messageId}` 原子增加 `reserved_balance`；
   - 若余额不足，立即向前端推送 `INSUFFICIENT_CREDITS` 事件（含充值/兑换码引导），同时仍可回落到 `buildLocalFallbackCoachReply()` 提供本地保底简评。
2. **`ai_settle`（收到完整有效回复后）**：
   - 按产品规则计算最终扣点（推荐前端展示「**按场景固定点数**」，后台 `credit_ledger.meta_json` 同步记录真实 token 数与估算美元成本，便于调价核算毛利；也可随时切换为 token 阶梯定价）；
   - 以 `idempotency_key = settle:${messageId}` 原子释放冻结额，优先从最快过期的 `credit_grants` 扣减，不足部分扣 `paid_balance`，更新 `credit_wallets` 并写 `credit_ledger`。
3. **`ai_refund`（上游报错 / 超时 / 无有效文本输出 / DO 异常收尾）**：
   - 以 `idempotency_key = refund:${messageId}` 全额释放 `reserved_balance`，不扣用户任何点数。
   - 对现有 `STALE_PENDING_MESSAGE_MS` 超时消息清理机制同步补充挂起预扣的自动对账退还任务（Scheduled Cron）。

---

## 6. 技术选型、安全边界与会话机制

### 6.1 为什么推荐「原生轻量 Workers + D1 + Web Crypto」而非重框架

| 对比项 | 原生轻量实现（推荐） | Better Auth + Drizzle ORM |
| :--- | :--- | :--- |
| **代码量与依赖** | 约 600–800 行纯 TS，**零新增运行时重依赖**（复用 Web Crypto 与 D1 原生 API） | 引入框架层 + ORM + 适配器，包体与冷启动开销更大 |
| **Worker CPU 预算** | 单次鉴权 < 1ms CPU，契合仓库极简工程风格 | 抽象层较厚，D1 调试与 `workerd` 迁移 CLI 需额外配置 |
| **与 DO / 账本融合** | 与 `GameCoachDO` WS Cookie 鉴权、两阶段扣费、现有 Vitest 测试无缝一体 | 需绕开或扩展插件适配 DO 状态机 |
| **可控性与安全审计** | Cookie / OTP / OAuth / 合并逻辑 100% 透明，无黑盒行为 | 插件迭代快，升级迁移需跟进 Breaking Changes |

### 6.2 会话与鉴权安全要点

- **HttpOnly Cookie 会话**：登录成功后签发 32 字节加密随机 Token，服务端 D1 仅存其 `SHA-256` 哈希，Cookie 设置 `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`（30 天滑动续期）。
- **WebSocket 鉴权升级**：同源 `/api/session/:gameId/ws` 握手请求会自动携带 Cookie，彻底废弃当前将口令明文拼入 `?passcode=` URL query 的做法（避免日志泄漏）。
- **CSRF 防护**：所有变更状态的 `POST / DELETE` API 校验 `Origin` / `Sec-Fetch-Site`（Apple `form_post` 回调单独校验短期 `state` Cookie）。
- **本地开发与平滑兼容**：`localhost` / `127.0.0.1` 开发环境保留现有 `FAMILY_PASSCODE` / `ALLOW_UNAUTHENTICATED_ACCESS` 兜底开关，不影响自动化测试与本地联调；线上生产环境由会话鉴权全面接管。

### 6.3 建议新增的目录规划

```text
worker/
├── auth/
│   ├── session.ts          # Cookie 签发、验证、滑动续期、登出
│   ├── emailOtp.ts         # OTP 生成、HMAC 校验、冷却与限流
│   ├── emailProvider.ts    # EmailProvider 抽象（Cloudflare / Resend / DirectMail）
│   ├── oauth.ts            # Apple(ES256 现签) / Google / Microsoft OIDC + 安全合并
│   ├── turnstile.ts        # Cloudflare Turnstile 服务端校验
│   └── routes.ts           # /api/auth/* 路由聚合
├── credits/
│   ├── ledger.ts           # 钱包查询、批次发放、预扣/结算/退还、对账
│   ├── redemption.ts       # 兑换码原子核销与管理端批量生成脚本
│   └── routes.ts           # /api/credits/*, /api/redeem 路由
├── db/
│   └── migrations/
│       └── 0001_account_and_credits.sql
└── playerDO.ts             # M4：按 user_id 命名的个人云同步 DO
```

---

## 7. 分阶段实施路线图

| 阶段 | 交付内容 | 可独立验收标准 |
| :--- | :--- | :--- |
| **M1：底座 + 邮箱 OTP + 资料编辑** | D1 建表；Session Cookie 与 Turnstile；`EmailProvider`（Resend 主发、Brevo 备用）；前端登录弹窗、账号状态栏、默认昵称头像与裁剪编辑（§2.3） | 任意外部邮箱（含 QQ/163）收到 6 位码成功登录，刷新保持会话，未登录游客仍可本地对弈；WS 切 Cookie 鉴权且通过归属隔离校验；支持昵称与头像编辑及恢复默认 |
| **M2：三方 OAuth + 账号中心** | 接入 Google + Microsoft + Apple（按设备智能置顶 + `form_post` + Private Relay 兼容）；「账号设置」支持绑定/解绑登录方式与合并规则 | 苹果设备弹窗顶部优先展示 Apple 登录；多方式绑定同一 `user_id`；手动绑定不自动合号 |
| **M3：Credit + 兑换码 + AI 扣费** | 钱包/批次/不可变账本；兑换码原子核销 UI；`geminiResponses` / `openaiResponses` 采集 usage；`GameCoachDO` 两阶段扣费与余额不足本地降级 | 并发兑换不超发；AI 点评正确扣点与记 token 成本；上游报错自动退还冻结额；白名单免扣可用 |
| **M4：PlayerDO 云同步 + 商业付费** | `PlayerDO` 同步段位/错题/对局/偏好与首次迁移；接入支付网关（Stripe / LemonSqueezy / 国内通道）与 Webhook 幂等入账 | 多端（Mac/iPad）登录后数据实时合并同步；支付回调幂等发放点数 |

---

## 8. 待确认决策清单

1. **Cloudflare 计划**：是否开通 **Workers Paid（$5/月）** 以启用 Cloudflare Email Sending 向任意外部邮箱发信？（若暂留 Free 计划，M1 可先用 **Resend 免费层 3,000 封/月、100 封/天**过渡）
2. **Apple 登录门槛**：目前是否已有付费 **Apple Developer Program（$99/年）**？如暂无，V1 是否先预留接口、优先上线 **邮箱 OTP + Google + Microsoft**？
3. **手机号登录**：是否同意 V1 仅预留数据库字段，**暂不接入短信通道**（V2 视用户量接阿里云号码认证或小程序一键授权）？
4. **Credit 展示与计价**：面向家长/学生展示倾向**按场景固定点数**（如单手点评 1 点、自由追问 2 点、深度复盘 5 点），还是**按实际 Token 阶梯扣点**？（无论哪种，后台账本都会记录真实 token 成本，且保留家庭/管理员免扣白名单）
5. **技术路线与启动顺序**：是否同意采用「**原生轻量 Workers + D1 + Web Crypto**」（不引入 Better Auth 等重框架），并按 **M1 → M2 → M3 → M4** 分阶段实施？
