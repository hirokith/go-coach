/**
 * 纯服务端环境变量驱动的云端大模型引擎解析器（支持 Google Gemini 与 OpenAI）
 *
 * 独立于 `cloudflare:workers` 运行时类型，便于在 Worker Durable Object 与 Vitest 单元测试间共享。
 */

export interface LlmEnvVars {
  LLM_PROVIDER?: string;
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

  // auto 模式：配置了 GEMINI_API_KEY 时优先走 Gemini；若双密钥并存则将另一方作为首字前配额/网关异常自动备选
  const out: ResolvedLlmTarget[] = [];
  if (geminiTarget) out.push(geminiTarget);
  if (openAiTarget) out.push(openAiTarget);
  return out;
}

export function shouldFailoverToBackupProvider(errMsg: string): boolean {
  return /HTTP (401|403|429|500|502|503|504)|insufficient_quota|credit_balance_exhausted|RESOURCE_EXHAUSTED|quota|rate limit/i.test(
    errMsg,
  );
}
