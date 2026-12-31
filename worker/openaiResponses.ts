/**
 * OpenAI `/v1/responses` (Responses API) 轻量原生 SSE 流式客户端
 *
 * 零重型 SDK 依赖，确保在 Cloudflare Workers Free 层单次 CPU 消耗低于 2ms；
 * 原生支持多档 `reasoning.effort`、`previous_response_id` 推理链续接、`prompt_cache_key`
 * 以及分阶段流式空闲看门狗（收到任意 SSE 数据块即自动续期，绝不因固定总时长误杀推理流）。
 */
import type { AppLocale } from '../shared/i18n';
import type { LlmTokenUsage } from '../shared/credits';
import { createStreamWatchdog } from './llmProvider';
import { COACH_CLIENT_TOOLS_SCHEMA, getStaticCoachInstructions } from './prompt';

export type ReasoningEffortLevel = 'none' | 'low' | 'medium' | 'high';

export type ResponseInputItem =
  | {
      role: 'user' | 'assistant';
      content: string;
    }
  | {
      type: 'function_call';
      call_id: string;
      name: string;
      arguments: string;
    }
  | {
      type: 'function_call_output';
      call_id: string;
      output: string;
    };

export interface ParsedFunctionCall {
  callId: string;
  name: string;
  argumentsJson: string;
}

export interface StreamResponsesOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  effort: ReasoningEffortLevel;
  promptCacheKey: string;
  locale?: AppLocale;
  previousResponseId?: string | null;
  input: ResponseInputItem[];
  onTextDelta: (delta: string) => void;
}

export interface StreamResponsesResult {
  responseId: string | null;
  fullText: string;
  functionCalls: ParsedFunctionCall[];
  usage?: LlmTokenUsage;
}

export async function streamOpenAiResponses(
  opts: StreamResponsesOptions,
): Promise<StreamResponsesResult> {
  const endpoint = `${opts.baseUrl.replace(/\/+$/, '')}/responses`;

  const body: Record<string, unknown> = {
    model: opts.model,
    instructions: getStaticCoachInstructions(opts.locale ?? 'zh-CN'),
    input: opts.input,
    tools: COACH_CLIENT_TOOLS_SCHEMA,
    prompt_cache_key: opts.promptCacheKey,
    stream: true,
  };

  if (opts.previousResponseId) {
    body.previous_response_id = opts.previousResponseId;
  }

  if (opts.effort !== 'none') {
    body.reasoning = { effort: opts.effort };
  }

  const watchdog = createStreamWatchdog({
    label: `openai/${opts.model}`,
    headersTimeoutMs: 40_000,
    firstChunkTimeoutMs: 95_000,
    idleChunkTimeoutMs: 60_000,
  });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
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
        if (parsed?.error?.message) {
          conciseReason = String(parsed.error.message);
        }
      } catch {
        // keep raw slice
      }
      throw new Error(`[openai/${opts.model}] OpenAI API HTTP ${res.status}: ${conciseReason}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let responseId: string | null = null;
    let fullText = '';
    const functionCalls: ParsedFunctionCall[] = [];
    const seenCallIds = new Set<string>();
    let streamError: string | null = null;
    let usage: LlmTokenUsage | undefined;

    const processEventLine = (dataStr: string) => {
      if (!dataStr || dataStr === '[DONE]') return;
      let evt: any;
      try {
        evt = JSON.parse(dataStr);
      } catch {
        return;
      }

      if (evt.response?.id && typeof evt.response.id === 'string') {
        responseId = evt.response.id;
      }

      if (evt.type === 'error') {
        streamError = String(evt.error?.message || evt.message || '云端大模型返回流式错误');
        return;
      }

      if (evt.type === 'response.failed') {
        streamError = String(
          evt.response?.error?.message || '云端大模型响应中断 (response.failed)',
        );
        return;
      }

      if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
        fullText += evt.delta;
        opts.onTextDelta(evt.delta);
        return;
      }

      if (evt.type === 'response.output_item.done' && evt.item?.type === 'function_call') {
        const callId = String(evt.item.call_id || evt.item.id || `call_${functionCalls.length + 1}`);
        if (!seenCallIds.has(callId)) {
          seenCallIds.add(callId);
          functionCalls.push({
            callId,
            name: String(evt.item.name || ''),
            argumentsJson: String(evt.item.arguments || '{}'),
          });
        }
        return;
      }

      if (evt.type === 'response.completed' && evt.response?.usage) {
        const u = evt.response.usage;
        usage = {
          provider: 'openai',
          model: opts.model,
          inputTokens: Number(u.input_tokens ?? 0),
          cachedInputTokens: Number(u.input_tokens_details?.cached_tokens ?? 0),
          outputTokens: Number(u.output_tokens ?? 0),
        };
      }

      if (evt.type === 'response.completed' && Array.isArray(evt.response?.output)) {
        for (const item of evt.response.output) {
          if (item?.type === 'function_call') {
            const callId = String(item.call_id || item.id || `call_${functionCalls.length + 1}`);
            if (!seenCallIds.has(callId)) {
              seenCallIds.add(callId);
              functionCalls.push({
                callId,
                name: String(item.name || ''),
                argumentsJson: String(item.arguments || '{}'),
              });
            }
          }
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
            throw new Error(`[openai/${opts.model}] ${streamError}`);
          }
        }
        nl = buffer.indexOf('\n');
      }
    }

    if (buffer.trim().startsWith('data:')) {
      processEventLine(buffer.trim().slice(5).trim());
      if (streamError) {
        throw new Error(`[openai/${opts.model}] ${streamError}`);
      }
    }

    return { responseId, fullText, functionCalls, ...(usage ? { usage } : {}) };
  } catch (err) {
    throw new Error(watchdog.formatAbortReason(err));
  } finally {
    watchdog.clear();
  }
}
