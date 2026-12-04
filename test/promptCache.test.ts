import { describe, expect, it } from 'vitest';
import { COACH_CLIENT_TOOLS_SCHEMA, STATIC_COACH_INSTRUCTIONS } from '../worker/prompt';

describe('Coach Agent 静态前缀缓存与工具契约验证', () => {
  it('确保静态前缀字符与估算 Token 量满足 OpenAI >=1024 tokens Prompt Caching 门槛', () => {
    const combinedJson = STATIC_COACH_INSTRUCTIONS + JSON.stringify(COACH_CLIENT_TOOLS_SCHEMA);
    // 中文字符与 JSON Schema 在 GPT tokenizer 中远超 1,024 tokens
    expect(combinedJson.length).toBeGreaterThan(2200);
    expect(COACH_CLIENT_TOOLS_SCHEMA.map((t) => t.name)).toEqual([
      'analyze_variation',
      'demonstrate_on_board',
    ]);
  });
});
