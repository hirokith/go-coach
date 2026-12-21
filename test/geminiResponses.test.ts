import { describe, expect, it, vi } from 'vitest';
import {
  compactHistoricalUserPayloadJson,
  createStreamWatchdog,
  resolveEffectiveGeminiBaseUrl,
  resolveLlmCandidates,
  shouldFailoverToBackupProvider,
} from '../worker/llmProvider';
import {
  buildGeminiThinkingConfig,
  convertHistoryToGeminiContents,
  GEMINI_FUNCTION_DECLARATIONS,
  sanitizeSchemaForGemini,
  streamGeminiResponses,
} from '../worker/geminiResponses';

describe('Google Gemini API 协议适配与纯环境变量双引擎路由', () => {
  it('递归剥离 Gemini Schema Proto 不支持的 additionalProperties 字段', () => {
    const cleaned = sanitizeSchemaForGemini({
      type: 'object',
      additionalProperties: false,
      properties: {
        items: {
          type: 'array',
          items: { type: 'object', additionalProperties: false, properties: { a: { type: 'string' } } },
        },
      },
    });

    expect(JSON.stringify(cleaned)).not.toContain('additionalProperties');
    expect(JSON.stringify(GEMINI_FUNCTION_DECLARATIONS)).not.toContain('additionalProperties');
    expect(GEMINI_FUNCTION_DECLARATIONS.map((f) => f.name)).toEqual([
      'analyze_variation',
      'demonstrate_on_board',
    ]);
  });

  it('按模型代际生成 thinkingConfig（Gemini 3/4 使用 thinkingLevel，Gemini 2.5 使用 thinkingBudget）', () => {
    expect(buildGeminiThinkingConfig('gemini-4-hydrogen', 'low')).toEqual({
      thinkingLevel: 'low',
    });
    expect(buildGeminiThinkingConfig('gemini-4-neon', 'medium')).toEqual({
      thinkingLevel: 'medium',
    });
    expect(buildGeminiThinkingConfig('gemini-2.5-flash', 'low')).toEqual({
      thinkingBudget: 512,
    });
    expect(buildGeminiThinkingConfig('gemini-2.5-pro', 'low')).toEqual({
      thinkingBudget: 1024,
    });
    expect(buildGeminiThinkingConfig('gemini-2.0-flash', 'medium')).toBeUndefined();
  });

  it('将连续同角色历史消息合并并保证首条为 user', () => {
    const contents = convertHistoryToGeminiContents([
      { role: 'assistant', content: '前置孤立回复应跳过' },
      { role: 'user', content: '第一问' },
      { role: 'user', content: '补充第二问' },
      { role: 'assistant', content: '老师回答' },
    ]);

    expect(contents).toEqual([
      { role: 'user', parts: [{ text: '第一问' }, { text: '补充第二问' }] },
      { role: 'model', parts: [{ text: '老师回答' }] },
    ]);
  });

  it('解析 Gemini SSE 流时过滤内部 thought 文本并完整保留 functionCall 的 thoughtSignature', async () => {
    const ssePayload = [
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: '内部思考链不应暴露给学生', thought: true, thoughtSignature: 'sig_thought_1' }],
            },
          },
        ],
      })}`,
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: '这手 C5 抢到了' }],
            },
          },
        ],
      })}`,
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: '左下急所！' },
                {
                  functionCall: {
                    id: 'fc_demo_1',
                    name: 'demonstrate_on_board',
                    args: {
                      moves: ['C5', 'D5'],
                      highlights: [{ coord: 'C5', tone: 'good', label: '急所' }],
                    },
                  },
                  thoughtSignature: 'sig_fc_2',
                },
              ],
            },
          },
        ],
      })}`,
      '',
    ].join('\n');

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload));
        controller.close();
      },
    });

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    const deltas: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    try {
      const res = await streamGeminiResponses({
        apiKey: 'AIzaSyTestKey123',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'models/gemini-4-hydrogen',
        effort: 'medium',
        input: [{ role: 'user', content: '请点评第 15 手' }],
        onTextDelta: (d) => deltas.push(d),
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = mockFetch.mock.calls[0]!;
      expect(calledUrl).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse',
      );
      expect((calledInit.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaSyTestKey123');

      expect(res.fullText).toBe('这手 C5 抢到了左下急所！');
      expect(deltas.join('')).toBe('这手 C5 抢到了左下急所！');
      expect(res.functionCalls).toHaveLength(1);
      expect(res.functionCalls[0]).toMatchObject({
        callId: 'fc_demo_1',
        rawId: 'fc_demo_1',
        name: 'demonstrate_on_board',
      });
      expect(res.rawModelParts.some((p) => p.thoughtSignature === 'sig_fc_2')).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('完全基于环境变量控制走 Gemini 或 OpenAI（支持 LLM_PROVIDER 显式锁定与 auto 智能识别）', () => {
    expect(
      resolveEffectiveGeminiBaseUrl({
        GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta',
        GEMINI_LOCAL_PROXY_PORT: '53124',
      }),
    ).toBe('http://localhost:53124/v1beta');

    // auto 模式且双密钥共存：优先 Gemini，同时保留 OpenAI 作为灾备第二候选
    const dual = resolveLlmCandidates(
      {
        GEMINI_API_KEY: 'AIzaSyServerGemini',
        OPENAI_API_KEY: 'sk-server-openai',
      },
      true,
    );
    expect(dual.map((c) => c.provider)).toEqual(['gemini', 'openai']);
    expect(dual[0]?.model).toBe('gemini-4-hydrogen');

    // LLM_PROVIDER=openai 显式锁定时仅走 OpenAI
    const lockedOpenAi = resolveLlmCandidates(
      {
        LLM_PROVIDER: 'openai',
        GEMINI_API_KEY: 'AIzaSyServerGemini',
        OPENAI_API_KEY: 'sk-server-openai',
      },
      false,
    );
    expect(lockedOpenAi.map((c) => c.provider)).toEqual(['openai']);

    // LLM_PROVIDER=gemini 显式锁定时仅走 Gemini（并支持 GOOGLE_API_KEY 别名）
    const lockedGemini = resolveLlmCandidates(
      {
        LLM_PROVIDER: 'gemini',
        GOOGLE_API_KEY: 'AIzaSyGoogleAlias',
        GEMINI_MODEL_FAST: 'gemini-3.5-flash-lite',
        OPENAI_API_KEY: 'sk-server-openai',
      },
      false,
    );
    expect(lockedGemini).toHaveLength(1);
    expect(lockedGemini[0]).toMatchObject({
      provider: 'gemini',
      apiKey: 'AIzaSyGoogleAlias',
      model: 'gemini-3.5-flash-lite',
    });

    // 误把 AIza 开头的密钥填进 OPENAI_API_KEY 时自动归入 Gemini
    const rescued = resolveLlmCandidates(
      {
        OPENAI_API_KEY: 'AIzaSyAccidentallyPlacedInOpenAiVar',
      },
      false,
    );
    expect(rescued).toHaveLength(1);
    expect(rescued[0]?.provider).toBe('gemini');
  });

  it('流式看门狗、超时自动切换备选引擎与历史大 JSON 瘦身正常工作', async () => {
    expect(shouldFailoverToBackupProvider('The operation was aborted due to timeout')).toBe(true);
    expect(shouldFailoverToBackupProvider('[gemini/gemini-4-hydrogen] 连接上游超时（45s 未收到 HTTP 响应头）')).toBe(true);
    expect(shouldFailoverToBackupProvider('[gemini/gemini-4-hydrogen] Gemini API HTTP 400: API key not valid')).toBe(true);

    // 模拟持续收到分片的流不会因单次间隔之和超过初始空闲阈值而被误杀
    const wd = createStreamWatchdog({
      label: 'openai/gpt-6-luna',
      headersTimeoutMs: 60,
      firstChunkTimeoutMs: 60,
      idleChunkTimeoutMs: 60,
    });
    wd.markHeadersReceived();
    await new Promise((r) => setTimeout(r, 35));
    wd.touchChunk();
    await new Promise((r) => setTimeout(r, 35));
    wd.touchChunk();
    expect(wd.signal.aborted).toBe(false);
    wd.clear();

    // 模拟真正卡死无后续分片时准确抛出带模型名与阶段的超时诊断
    const stalled = createStreamWatchdog({
      label: 'openai/gpt-6-luna',
      headersTimeoutMs: 25,
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(stalled.signal.aborted).toBe(true);
    expect(stalled.formatAbortReason(new Error('aborted'))).toContain(
      '[openai/gpt-6-luna] 连接上游超时',
    );
    stalled.clear();

    // 历史 user 消息剥离重型 factSheet / keyMoments 原始树，仅保留核心摘要
    const heavyPayload = `[学生已切换至棋盘第 55 手 (nodeId=n55)]\n${JSON.stringify({
      mode: 'move_review',
      nodeId: 'n55',
      moveNum: 55,
      studentQuestion: '这手为什么亏了？',
      factSheet: {
        moveNum: 55,
        playedCoord: 'H5',
        bestCoord: 'F4',
        ptLoss: 8.4,
        severity: 'mistake',
        bestPv: ['F4', 'D12', 'F5', 'C12'],
        tacticalNotesZh: new Array(30).fill('冗长历史细节'),
      },
    })}`;
    const slimmed = compactHistoricalUserPayloadJson(heavyPayload);
    expect(slimmed).toContain('[学生已切换至棋盘第 55 手 (nodeId=n55)]');
    expect(slimmed).toContain('"factSummary"');
    expect(slimmed).toContain('"studentQuestion":"这手为什么亏了？"');
    expect(slimmed).not.toContain('冗长历史细节');
  });
});
