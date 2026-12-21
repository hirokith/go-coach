/**
 * 纯服务端环境变量驱动的云端大模型引擎解析器与流式空闲看门狗（支持 Google Gemini 与 OpenAI）
 *
 * 独立于 `cloudflare:workers` 运行时类型，便于在 Worker Durable Object 与 Vitest 单元测试间共享。
 */

export interface LlmEnvVars {
  LLM_PROVIDER?: string;
  LLM_REASONING_EFFORT?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  GEMINI_BASE_URL?: string;
  GEMINI_LOCAL_PROXY_PORT?: string;
  GEMINI_MODEL_FAST?: string;
  GEMINI_MODEL_DEEP?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  OPENAI_LOCAL_PROXY_PORT?: string;
  OPENAI_MODEL_FAST?: string;
  OPENAI_MODEL_DEEP?: string;
}

export interface ResolvedLlmTarget {
  provider: 'gemini' | 'openai';
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function resolveEffectiveOpenAiBaseUrl(
  env: Pick<LlmEnvVars, 'OPENAI_BASE_URL' | 'OPENAI_LOCAL_PROXY_PORT'>,
): string {
  const rawBase = env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1';
  const localPort = env.OPENAI_LOCAL_PROXY_PORT?.trim();
  if (localPort && /^\d{2,5}$/.test(localPort)) {
    try {
      const parsed = new URL(rawBase);
      const pathPart = parsed.pathname.replace(/\/+$/, '') || '/v1';
      return `http://localhost:${localPort}${pathPart}`;
    } catch {
      return `http://localhost:${localPort}/v1`;
    }
  }
  return rawBase;
}

export function resolveEffectiveGeminiBaseUrl(
  env: Pick<LlmEnvVars, 'GEMINI_BASE_URL' | 'GEMINI_LOCAL_PROXY_PORT'>,
): string {
  const rawBase =
    env.GEMINI_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta';
  const localPort = env.GEMINI_LOCAL_PROXY_PORT?.trim();
  if (localPort && /^\d{2,5}$/.test(localPort)) {
    try {
      const parsed = new URL(rawBase);
      const pathPart = parsed.pathname.replace(/\/+$/, '') || '/v1beta';
      return `http://localhost:${localPort}${pathPart}`;
    } catch {
      return `http://localhost:${localPort}/v1beta`;
    }
  }
  return rawBase;
}

/**
 * 纯基于服务端环境变量解析当前可用的大模型目标（`LLM_PROVIDER`: `auto` | `gemini` | `openai`）
 */
export function resolveLlmCandidates(
  env: LlmEnvVars,
  useDeepModel: boolean,
): ResolvedLlmTarget[] {
  let geminiKey = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim() || '';
  let openAiKey = env.OPENAI_API_KEY?.trim() || '';

  // 容错：若误将 AIza 开头的 Gemini 密钥填进 OPENAI_API_KEY，自动识别为 Gemini 密钥
  if (!geminiKey && openAiKey.startsWith('AIza')) {
    geminiKey = openAiKey;
    openAiKey = '';
  }

  const geminiTarget: ResolvedLlmTarget | null = geminiKey
    ? {
        provider: 'gemini',
        apiKey: geminiKey,
        baseUrl: resolveEffectiveGeminiBaseUrl(env),
        model: useDeepModel
          ? env.GEMINI_MODEL_DEEP?.trim() || 'gemini-4-hydrogen'
          : env.GEMINI_MODEL_FAST?.trim() || 'gemini-4-hydrogen',
      }
    : null;

  const openAiTarget: ResolvedLlmTarget | null = openAiKey
    ? {
        provider: 'openai',
        apiKey: openAiKey,
        baseUrl: resolveEffectiveOpenAiBaseUrl(env),
        model: useDeepModel
          ? env.OPENAI_MODEL_DEEP?.trim() || 'gpt-6-luna'
          : env.OPENAI_MODEL_FAST?.trim() || 'gpt-6-luna',
      }
    : null;

  const envProvider = (env.LLM_PROVIDER ?? 'auto').trim().toLowerCase();
  if (envProvider === 'gemini' || envProvider === 'google') {
    return geminiTarget ? [geminiTarget] : [];
  }
  if (envProvider === 'openai') {
    return openAiTarget ? [openAiTarget] : [];
  }

  // auto 模式：配置了 GEMINI_API_KEY 时优先走 Gemini；若双密钥并存则将另一方作为首字前异常/超时自动备选
  const out: ResolvedLlmTarget[] = [];
  if (geminiTarget) out.push(geminiTarget);
  if (openAiTarget) out.push(openAiTarget);
  return out;
}

export function shouldFailoverToBackupProvider(errMsg: string): boolean {
  return /HTTP (400|401|403|404|408|429|500|502|503|504|522|524)|timeout|timed out|超时|aborted|TimeoutError|fetch failed|network|insufficient_quota|credit_balance_exhausted|RESOURCE_EXHAUSTED|quota|rate limit|API key not valid/i.test(
    errMsg,
  );
}

export interface StreamWatchdog {
  signal: AbortSignal;
  /** 收到 HTTP 响应头后切换到首包/流式空闲计时 */
  markHeadersReceived: () => void;
  /** 每次收到任意 SSE 数据分片（含心跳/思考块/正文增量）时续期重置空闲计时器 */
  touchChunk: () => void;
  /** 清理定时器 */
  clear: () => void;
  /** 若由本看门狗触发中断，返回带阶段与模型名的明确诊断文案 */
  formatAbortReason: (fallbackErr: unknown) => string;
}

/**
 * 分阶段流式活跃看门狗：
 * 替代原先绑在 `fetch()` 上的固定 55s 总时长硬截断（`AbortSignal.timeout(55_000)`），
 * 只要上游持续返回 SSE 分片（包括推理心跳或长文推流），计时器就会不断续期，绝不误杀正常流；
 * 仅在连接挂起或流真正卡死无任何字节到达时中止，并给出精确到阶段的错误诊断。
 */
export function createStreamWatchdog(opts: {
  label: string;
  headersTimeoutMs?: number;
  firstChunkTimeoutMs?: number;
  idleChunkTimeoutMs?: number;
}): StreamWatchdog {
  const headersTimeoutMs = opts.headersTimeoutMs ?? 40_000;
  const firstChunkTimeoutMs = opts.firstChunkTimeoutMs ?? 95_000;
  const idleChunkTimeoutMs = opts.idleChunkTimeoutMs ?? 60_000;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let phase: 'connecting' | 'waiting_first_chunk' | 'streaming_idle' = 'connecting';
  let abortedReason: string | null = null;

  const arm = (ms: number, currentPhase: typeof phase) => {
    phase = currentPhase;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      const sec = Math.round(ms / 1000);
      if (currentPhase === 'connecting') {
        abortedReason = `[${opts.label}] 连接上游超时（${sec}s 未收到 HTTP 响应头）`;
      } else if (currentPhase === 'waiting_first_chunk') {
        abortedReason = `[${opts.label}] 等待模型推理首包超时（${sec}s 未收到首个 SSE 分片）`;
      } else {
        abortedReason = `[${opts.label}] 流式传输空闲超时（连续 ${sec}s 未收到后续数据）`;
      }
      controller.abort(new Error(abortedReason));
    }, ms);
  };

  arm(headersTimeoutMs, 'connecting');

  return {
    signal: controller.signal,
    markHeadersReceived() {
      if (!controller.signal.aborted) {
        arm(firstChunkTimeoutMs, 'waiting_first_chunk');
      }
    },
    touchChunk() {
      if (!controller.signal.aborted) {
        arm(idleChunkTimeoutMs, 'streaming_idle');
      }
    },
    clear() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
    formatAbortReason(fallbackErr: unknown) {
      if (abortedReason) return abortedReason;
      const raw = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      return raw.startsWith(`[${opts.label}]`) ? raw : `[${opts.label}] ${raw}`;
    },
  };
}

/**
 * 精简历史 `llm_items` 上下文：
 * 1. 只取最近 `maxItems` 条（修复旧版 `ORDER BY seq ASC LIMIT 120` 超过 120 条后会丢掉最新提问的隐患）；
 * 2. 对非最新一轮的历史 `user` JSON 自动剥离沉重的旧盘面 `factSheet` / `keyMoments` / `boardSelection.chains`，
 *    仅保留当轮核心摘要，将多轮对话输入体积压缩 80%+，显著降低推理模型首字延迟。
 */
export function compactHistoricalUserPayloadJson(rawContent: string): string {
  const nlIdx = rawContent.indexOf('\n{');
  const prefix = nlIdx >= 0 ? rawContent.slice(0, nlIdx + 1) : '';
  const jsonPart = nlIdx >= 0 ? rawContent.slice(nlIdx + 1) : rawContent.trim();
  if (!jsonPart.startsWith('{')) return rawContent;

  try {
    const parsed = JSON.parse(jsonPart) as Record<string, any>;
    const slim: Record<string, unknown> = {
      mode: parsed.mode,
      nodeId: parsed.nodeId,
      moveNum: parsed.moveNum,
    };
    if (parsed.studentQuestion) {
      slim.studentQuestion = parsed.studentQuestion;
    }
    if (parsed.factSheet && typeof parsed.factSheet === 'object') {
      slim.factSummary = {
        moveNum: parsed.factSheet.moveNum,
        playedCoord: parsed.factSheet.playedCoord,
        bestCoord: parsed.factSheet.bestCoord,
        ptLoss: parsed.factSheet.ptLoss,
        severity: parsed.factSheet.severity,
      };
    }
    if (Array.isArray(parsed.keyMoments)) {
      slim.keyMomentsMoves = parsed.keyMoments.map((m: any) => ({
        moveNum: m?.moveNum,
        playedCoord: m?.playedCoord,
        bestCoord: m?.bestCoord,
        ptLoss: m?.ptLoss,
      }));
    }
    if (parsed.boardSelection?.summaryZh) {
      slim.selectionSummaryZh = parsed.boardSelection.summaryZh;
    }
    return `${prefix}${JSON.stringify(slim)}`;
  } catch {
    return rawContent;
  }
}
