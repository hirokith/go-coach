/**
 * Google Gemini (`streamGenerateContent?alt=sse`) 轻量原生 SSE 流式客户端
 *
 * 零重型 SDK 依赖，适配 Cloudflare Workers / Durable Objects 运行时：
 * 1. 支持 Gemini 4 (`gemini-4-hydrogen` / `gemini-4-neon` / `gemini-4-carbon`)、Gemini 3.x 与 Gemini 2.5 系列模型；
 * 2. 自动按模型代际映射推理配置（Gemini 3/4 使用 `thinkingLevel`，Gemini 2.5 使用 `thinkingBudget`）；
 * 3. 自动剥离 JSON Schema 中 Gemini `Schema` Proto 不支持的 `additionalProperties` 字段，避免 400 校验错误；
 * 4. 完整保留工具调用轮次的原始 `parts`（含 `thought: true` 与 `thoughtSignature`），同时严禁内部思考文本混入对外讲评流；
 * 5. 采用分阶段流式活跃看门狗（收到任意思考块或正文增量即自动续期），避免固定总时长截断长回复。
 */
import type { AppLocale } from '../shared/i18n';
import type { LlmTokenUsage } from '../shared/credits';
import { createStreamWatchdog } from './llmProvider';
import type {
  ParsedFunctionCall,
  ReasoningEffortLevel,
  ResponseInputItem,
} from './openaiResponses';
import { COACH_CLIENT_TOOLS_SCHEMA, getStaticCoachInstructions } from './prompt';

export interface GeminiFunctionCallPart {
  name: string;
  args?: Record<string, unknown>;
  id?: string;
}

export interface GeminiFunctionResponsePart {
  name: string;
  response: Record<string, unknown>;
  id?: string;
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCallPart;
  functionResponse?: GeminiFunctionResponsePart;
  [key: string]: unknown;
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export interface ParsedGeminiFunctionCall extends ParsedFunctionCall {
  rawId?: string;
}

export interface StreamGeminiOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  effort: ReasoningEffortLevel;
  locale?: AppLocale;
  input: ResponseInputItem[];
  /** 工具续接轮次传入的完整上下文（含上一轮 model 的原始 parts 及 thoughtSignature） */
  continuationContents?: GeminiContent[];
  onTextDelta: (delta: string) => void;
}

export interface StreamGeminiResult {
  fullText: string;
  functionCalls: ParsedGeminiFunctionCall[];
  /** 传给本轮请求的 contents，便于工具挂起后拼装下一轮续接历史 */
  requestContents: GeminiContent[];
  /** 本轮模型返回的完整原始 parts（保留 thoughtSignature，供 functionResponse 续接） */
  rawModelParts: GeminiPart[];
  usage?: LlmTokenUsage;
}

/**
 * 递归剥离 Gemini `FunctionDeclaration.parameters` 不支持的 `additionalProperties` 等扩展键
 */
export function sanitizeSchemaForGemini(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map(sanitizeSchemaForGemini);
  }
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
      if (k === 'additionalProperties') continue;
      out[k] = sanitizeSchemaForGemini(v);
    }
    return out;
  }
  return schema;
}

export const GEMINI_FUNCTION_DECLARATIONS = COACH_CLIENT_TOOLS_SCHEMA.map((tool) => ({
  name: tool.name,
  description: tool.description,
  parameters: sanitizeSchemaForGemini(tool.parameters),
}));

/**
 * 将通用历史消息列表转换为符合 Gemini 交替角色规范的 `contents`
 */
export function convertHistoryToGeminiContents(items: ResponseInputItem[]): GeminiContent[] {
  const contents: GeminiContent[] = [];

  for (const item of items) {
    if (!('role' in item)) continue;
    const text = item.content.trim();
    if (!text) continue;

    const role: 'user' | 'model' = item.role === 'assistant' ? 'model' : 'user';
    if (contents.length === 0 && role === 'model') {
      // Gemini 要求首条消息必须为 user
      continue;
    }

    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  return contents;
}

/**
 * 按模型代际构造安全的 `thinkingConfig`
 */
export function buildGeminiThinkingConfig(
  cleanModel: string,
  effort: ReasoningEffortLevel,
): Record<string, unknown> | undefined {
  const m = cleanModel.toLowerCase();
  if (m.startsWith('gemini-4') || m.startsWith('gemini-3')) {
    const level = effort === 'none' ? 'low' : effort;
    return { thinkingLevel: level };
  }
  if (m.startsWith('gemini-2.5')) {
    if (effort === 'none' || effort === 'low') {
      return { thinkingBudget: m.includes('pro') ? 1024 : 512 };
    }
    return { thinkingBudget: effort === 'high' ? 4096 : 2048 };
  }
  return undefined;
}

export async function streamGeminiResponses(
  opts: StreamGeminiOptions,
): Promise<StreamGeminiResult> {
  const cleanModel = opts.model.trim().replace(/^models\//, '') || 'gemini-4-hydrogen';
  const base = opts.baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;

  const requestContents =
    opts.continuationContents && opts.continuationContents.length > 0
      ? opts.continuationContents
      : convertHistoryToGeminiContents(opts.input);

  const thinkingConfig = buildGeminiThinkingConfig(cleanModel, opts.effort);
  const generationConfig: Record<string, unknown> = {};
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const body: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: getStaticCoachInstructions(opts.locale ?? 'zh-CN') }],
    },
    contents: requestContents,
    tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };

  const watchdog = createStreamWatchdog({
    label: `gemini/${cleanModel}`,
    headersTimeoutMs: 45_000,
    firstChunkTimeoutMs: 95_000,
    idleChunkTimeoutMs: 60_000,
  });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
      },
      body: JSON.stringify(body),
      signal: watchdog.signal,
    });

    watchdog.markHeadersReceived();

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '');
      let conciseReason = errText.slice(0, 260);
      try {
        const parsed = JSON.parse(errText);
        const msg = Array.isArray(parsed)
          ? parsed[0]?.error?.message
          : parsed?.error?.message;
        if (msg) {
          conciseReason = String(msg);
        }
      } catch {
        // keep raw slice
      }
      throw new Error(`[gemini/${cleanModel}] Gemini API HTTP ${res.status}: ${conciseReason}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    const functionCalls: ParsedGeminiFunctionCall[] = [];
    const rawModelParts: GeminiPart[] = [];
    let streamError: string | null = null;
    let usage: LlmTokenUsage | undefined;

    const appendRawPart = (part: GeminiPart) => {
      const prev = rawModelParts[rawModelParts.length - 1];
      const isPlainMergeableText =
        typeof part.text === 'string' &&
        !part.thought &&
        !part.thoughtSignature &&
        !part.functionCall &&
        prev &&
        typeof prev.text === 'string' &&
        !prev.thought &&
        !prev.thoughtSignature &&
        !prev.functionCall;

      if (isPlainMergeableText && prev) {
        prev.text = `${prev.text}${part.text}`;
      } else {
        rawModelParts.push(part);
      }
    };

    const processEventLine = (dataStr: string) => {
      if (!dataStr || dataStr === '[DONE]') return;
      let evt: any;
      try {
        evt = JSON.parse(dataStr);
      } catch {
        return;
      }

      if (evt.error) {
        streamError = String(evt.error.message || 'Gemini 流式响应返回错误');
        return;
      }

      if (evt.promptFeedback?.blockReason) {
        streamError = `Gemini 请求被安全策略拦截 (${String(evt.promptFeedback.blockReason)})`;
        return;
      }

      if (evt.usageMetadata && typeof evt.usageMetadata === 'object') {
        const um = evt.usageMetadata;
        usage = {
          provider: 'gemini',
          model: cleanModel,
          inputTokens: Number(um.promptTokenCount ?? 0),
          cachedInputTokens: Number(um.cachedContentTokenCount ?? 0),
          outputTokens: Number(um.candidatesTokenCount ?? 0),
          ...(um.thoughtsTokenCount !== undefined
            ? { thoughtTokens: Number(um.thoughtsTokenCount) }
            : {}),
        };
      }

      const candidate = evt.candidates?.[0];
      if (!candidate) return;

      const parts: unknown[] = Array.isArray(candidate.content?.parts)
        ? candidate.content.parts
        : [];

      for (const rawPart of parts) {
        if (!rawPart || typeof rawPart !== 'object') continue;
        const part = rawPart as GeminiPart;
        appendRawPart(part);

        if (!part.thought && typeof part.text === 'string' && part.text.length > 0) {
          fullText += part.text;
          opts.onTextDelta(part.text);
        }

        if (part.functionCall && typeof part.functionCall.name === 'string') {
          const rawId =
            typeof part.functionCall.id === 'string' && part.functionCall.id
              ? part.functionCall.id
              : undefined;
          const callId = rawId ?? `gemini_call_${functionCalls.length + 1}_${Date.now()}`;
          functionCalls.push({
            callId,
            ...(rawId ? { rawId } : {}),
            name: part.functionCall.name,
            argumentsJson: JSON.stringify(part.functionCall.args ?? {}),
          });
        }
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      watchdog.touchChunk();
      buffer += decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line.startsWith('data:')) {
          processEventLine(line.slice(5).trim());
          if (streamError) {
            throw new Error(`[gemini/${cleanModel}] ${streamError}`);
          }
        }
        nl = buffer.indexOf('\n');
      }
    }

    if (buffer.trim().startsWith('data:')) {
      processEventLine(buffer.trim().slice(5).trim());
      if (streamError) {
        throw new Error(`[gemini/${cleanModel}] ${streamError}`);
      }
    }

    return {
      fullText,
      functionCalls,
      requestContents,
      rawModelParts,
      ...(usage ? { usage } : {}),
    };
  } catch (err) {
    throw new Error(watchdog.formatAbortReason(err));
  } finally {
    watchdog.clear();
  }
}
