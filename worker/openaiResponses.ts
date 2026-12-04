/**
 * OpenAI `/v1/responses` (Responses API) 轻量原生 SSE 流式客户端
 *
 * 零重型 SDK 依赖，确保在 Cloudflare Workers Free 层单次 CPU 消耗低于 2ms；
 * 原生支持 `gpt-6-luna` / `gpt-6-sol` 的多档 `reasoning.effort` 调节与 `prompt_cache_key`。
 */
import { COACH_CLIENT_TOOLS_SCHEMA, STATIC_COACH_INSTRUCTIONS } from './prompt';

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
  input: ResponseInputItem[];
  onTextDelta: (delta: string) => void;
}

export interface StreamResponsesResult {
  fullText: string;
  functionCalls: ParsedFunctionCall[];
}

export async function streamOpenAiResponses(
  opts: StreamResponsesOptions,
): Promise<StreamResponsesResult> {
  const endpoint = `${opts.baseUrl.replace(/\/+$/, '')}/responses`;

  const body: Record<string, unknown> = {
    model: opts.model,
    instructions: STATIC_COACH_INSTRUCTIONS,
    input: opts.input,
    tools: COACH_CLIENT_TOOLS_SCHEMA,
    prompt_cache_key: opts.promptCacheKey,
    stream: true,
  };

  if (opts.effort !== 'none') {
    body.reasoning = { effort: opts.effort };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI Responses API 请求失败 (${res.status}): ${errText.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  const functionCalls: ParsedFunctionCall[] = [];
  const seenCallIds = new Set<string>();

  const processEventLine = (dataStr: string) => {
    if (!dataStr || dataStr === '[DONE]') return;
    let evt: any;
    try {
      evt = JSON.parse(dataStr);
    } catch {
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
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line.startsWith('data:')) {
        processEventLine(line.slice(5).trim());
      }
      nl = buffer.indexOf('\n');
    }
  }

  if (buffer.trim().startsWith('data:')) {
    processEventLine(buffer.trim().slice(5).trim());
  }

  return { fullText, functionCalls };
}
